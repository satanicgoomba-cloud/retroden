// Runs one arcade game in a libretro core (FBNeo) with no window, for helper/arcade.js, which compiles this the first
// time it's needed: clang -O2 -o host arcade-host.c -framework CoreGraphics -framework ImageIO -framework CoreFoundation
//   host <core.dylib> <game.zip> <system folder> <save folder> <gun: 0|1> <save state file>
// Out: [type][length, 32 bits][data]: 1 = a JPEG picture, 2 = stereo 16-bit sound, 3 = JSON.
// In, one per line: "aim <player> x y" (0…1 from the top left), "off <player>", "reset", "save", "load", "btn <player> <libretro pad button> <0|1>".
// It stops when its input closes, so it can never outlive the helper.
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <mach/mach_time.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

struct game_info { const char *path; const void *data; size_t size; const char *meta; };
struct geometry { unsigned base_width, base_height, max_width, max_height; float aspect; };
struct av_info { struct geometry geometry; struct { double fps, rate; } timing; };
struct variable { const char *key, *value; };
enum { DEV_JOYPAD = 1, DEV_LIGHTGUN = 4 };

static const char *sysDir, *saveDir;
static int gun, format, rotation, eof, again, keep; // format: 0 = 0RGB1555, 1 = XRGB8888, 2 = RGB565
static double aimX[2] = { 0.5, 0.5 }, aimY[2] = { 0.5, 0.5 }, aspect = 0; static bool off[2] = { false, true };
static bool pad[4][16];
static uint32_t *pic; static size_t picSize; static bool fresh; static unsigned picW, picH;
static int16_t *snd; static size_t sndLen, sndCap;

static void out(int type, const void *data, size_t n) {
  uint8_t h[5] = { (uint8_t)type, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255 };
  if (fwrite(h, 1, 5, stdout) != 5 || fwrite(data, 1, n, stdout) != n || fflush(stdout)) exit(0);
}
static void say(const char *f, ...) { char b[400]; va_list a; va_start(a, f); vsnprintf(b, sizeof b, f, a); va_end(a); out(3, b, strlen(b)); }
static void corelog(int level, const char *f, ...) { if (level < 2) return; va_list a; va_start(a, f); vfprintf(stderr, f, a); va_end(a); }
static void shape(const struct geometry *g) { if (g->aspect > 0 && g->aspect != aspect) say("{\"aspect\":%.4f}", aspect = g->aspect); }

static bool environment(unsigned cmd, void *d) {
  switch (cmd) {
    case 1: rotation = *(unsigned *)d & 3; return true;
    case 3: *(bool *)d = true; return true;                      // a frame may repeat the one before
    case 9: *(const char **)d = sysDir; return true;
    case 10: format = *(int *)d; return format >= 0 && format <= 2;
    case 15: { // settings: the core's own defaults, apart from these
      struct variable *v = d; v->value = NULL;
      if (!strcmp(v->key, "fbneo-lightgun-crosshair-emulation")) v->value = "always hide"; // (the room shows where you aim);
      if (!strcmp(v->key, "fbneo-samplerate")) v->value = "48000";
      return v->value != NULL; }
    case 17: *(bool *)d = false; return true;
    case 27: *(void **)d = (void *)corelog; return true;
    case 31: *(const char **)d = saveDir; return true;
    case 32: shape(&((struct av_info *)d)->geometry); return true;
    case 37: shape(d); return true;
    default: return false;
  }
}
static void video(const void *data, unsigned w, unsigned h, size_t pitch) {
  if (!data || !w || !h) return;
  if (picSize < (size_t)w * h) { picSize = (size_t)w * h; pic = realloc(pic, picSize * 4); }
  bool side = rotation & 1; picW = side ? h : w; picH = side ? w : h;
  for (unsigned y = 0; y < h; y++) {
    const uint8_t *row = (const uint8_t *)data + y * pitch;
    for (unsigned x = 0; x < w; x++) {
      uint32_t p;
      if (format == 1) p = ((const uint32_t *)row)[x];
      else { unsigned v = ((const uint16_t *)row)[x], r = format == 2 ? v >> 11 : (v >> 10) & 31, b = v & 31, g = format == 2 ? (v >> 5) & 63 : ((v >> 5) & 31) << 1; p = (r << 3 | r >> 2) << 16 | (g << 2 | g >> 4) << 8 | (b << 3 | b >> 2); }
      size_t to = rotation == 0 ? (size_t)y * w + x : rotation == 1 ? (size_t)(w - 1 - x) * h + y : rotation == 2 ? (size_t)(h - 1 - y) * w + (w - 1 - x) : (size_t)x * h + (h - 1 - y);
      pic[to] = p;
    }
  }
  fresh = true;
}
static size_t audioBatch(const int16_t *d, size_t frames) {
  if (sndLen + frames * 2 > sndCap) { sndCap = (sndLen + frames * 2) * 2; snd = realloc(snd, sndCap * 2); }
  memcpy(snd + sndLen, d, frames * 4); sndLen += frames * 2; return frames;
}
static void audioOne(int16_t l, int16_t r) { int16_t s[2] = { l, r }; audioBatch(s, 1); }

static void poll(void) {
  static char b[8192]; static size_t n;
  for (;;) {
    ssize_t got = read(0, b + n, sizeof b - 1 - n);
    if (got == 0) { eof = 1; return; }
    if (got < 0) return;
    n += got; b[n] = 0;
    char *s = b, *e;
    while ((e = strchr(s, '\n'))) {
      *e = 0; double x, y; unsigned p, i, v;
      if (sscanf(s, "aim %u %lf %lf", &p, &x, &y) == 3 && p < 2) { aimX[p] = x; aimY[p] = y; off[p] = x < 0 || x > 1 || y < 0 || y > 1; }
      else if (sscanf(s, "off %u", &p) == 1 && p < 2) off[p] = true;
      else if (!strcmp(s, "reset")) again = 1;
      else if (!strcmp(s, "save")) keep = 1;
      else if (!strcmp(s, "load")) keep = 2;
      else if (sscanf(s, "btn %u %u %u", &p, &i, &v) == 3 && p < 4 && i < 16) pad[p][i] = v;
      s = e + 1;
    }
    n -= s - b; memmove(b, s, n);
    if (n == sizeof b - 1) n = 0;
  }
}
// Save states: written beside the old one first, so a full disk can't cost you the state you had.
static const char *stateSave(const char *file, size_t n, bool (*get)(void *, size_t)) {
  if (!n) return "This game can't save states";
  uint8_t *b = calloc(1, n); char tmp[2048]; snprintf(tmp, sizeof tmp, "%s.new", file);
  bool ok = b && get(b, n); FILE *f = ok ? fopen(tmp, "wb") : NULL;
  ok = f && fwrite(b, 1, n, f) == n; if (f && fclose(f)) ok = false;
  free(b); if (ok) ok = !rename(tmp, file); else remove(tmp);
  return ok ? "State saved" : "Could not save the state";
}
static const char *stateLoad(const char *file, bool (*set)(const void *, size_t)) {
  FILE *f = fopen(file, "rb"); if (!f) return "No saved state yet";
  fseek(f, 0, SEEK_END); long n = ftell(f); rewind(f);
  uint8_t *b = n > 0 ? malloc(n) : NULL; bool ok = b && fread(b, 1, n, f) == (size_t)n; fclose(f);
  ok = ok && set(b, n); free(b); return ok ? "State loaded" : "That saved state doesn't fit this game any more";
}
static int16_t input(unsigned port, unsigned dev, unsigned index, unsigned id) {
  if (port > 3) return 0;
  if ((dev & 255) == DEV_JOYPAD) return id < 16 ? pad[port][id] : 0;
  if ((dev & 255) == DEV_LIGHTGUN && gun && port < 2) switch (id) { // pad buttons: 0 = trigger, 8 = reload or grenade, 2 = coin, 3 = start
    case 13: return off[port] ? -0x8000 : (int16_t)(aimX[port] * 0xfffe - 0x7fff);
    case 14: return off[port] ? -0x8000 : (int16_t)(aimY[port] * 0xfffe - 0x7fff);
    case 15: return off[port];
    case 2: return pad[port][0]; case 3: return pad[port][8]; case 4: return pad[port][1]; case 8: return pad[port][9];
    case 6: return pad[port][3]; case 7: return pad[port][2];
    case 9: return pad[port][4]; case 10: return pad[port][5]; case 11: return pad[port][6]; case 12: return pad[port][7];
  }
  return 0;
}
static void picture(void) {
  static CGColorSpaceRef cs; static CFDictionaryRef opt;
  if (!cs) {
    cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB); double q = 0.86; CFNumberRef n = CFNumberCreate(NULL, kCFNumberDoubleType, &q);
    opt = CFDictionaryCreate(NULL, (const void *[]){ kCGImageDestinationLossyCompressionQuality }, (const void *[]){ n }, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  }
  CGContextRef c = CGBitmapContextCreate(pic, picW, picH, 8, picW * 4, cs, kCGImageAlphaNoneSkipFirst | kCGBitmapByteOrder32Little);
  CGImageRef im = CGBitmapContextCreateImage(c); CFMutableDataRef d = CFDataCreateMutable(NULL, 0);
  CGImageDestinationRef to = CGImageDestinationCreateWithData(d, CFSTR("public.jpeg"), 1, NULL);
  CGImageDestinationAddImage(to, im, opt);
  if (CGImageDestinationFinalize(to)) out(1, CFDataGetBytePtr(d), CFDataGetLength(d));
  CFRelease(to); CFRelease(d); CGImageRelease(im); CGContextRelease(c);
}
static double now(void) { static mach_timebase_info_data_t t; if (!t.denom) mach_timebase_info(&t); return mach_absolute_time() * (double)t.numer / t.denom / 1e9; }
static void sleepUntil(double s) { static mach_timebase_info_data_t t; mach_timebase_info(&t); mach_wait_until((uint64_t)(s * 1e9 * t.denom / t.numer)); }

int main(int argc, char **argv) {
  if (argc < 7) return 2;
  sysDir = argv[3]; saveDir = argv[4]; gun = atoi(argv[5]);
  // only our messages may go out this way: anything the core prints goes to the error output instead
  int real = dup(1); dup2(2, 1); stdout = fdopen(real, "w"); setvbuf(stdout, NULL, _IOFBF, 1 << 18);
  fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);
  void *so = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!so) { say("{\"error\":\"The arcade emulator could not be opened\"}"); fprintf(stderr, "%s\n", dlerror()); return 1; }
#define FN(ret, name, ...) ret (*name)(__VA_ARGS__) = dlsym(so, "retro_" #name); if (!name) return 1
  FN(void, set_environment, bool (*)(unsigned, void *)); FN(void, set_video_refresh, void (*)(const void *, unsigned, unsigned, size_t));
  FN(void, set_audio_sample, void (*)(int16_t, int16_t)); FN(void, set_audio_sample_batch, size_t (*)(const int16_t *, size_t));
  FN(void, set_input_poll, void (*)(void)); FN(void, set_input_state, int16_t (*)(unsigned, unsigned, unsigned, unsigned));
  FN(void, init, void); FN(bool, load_game, const struct game_info *); FN(void, get_system_av_info, struct av_info *);
  FN(void, set_controller_port_device, unsigned, unsigned); FN(void, run, void); FN(void, reset, void); FN(void, unload_game, void);
  FN(size_t, serialize_size, void); FN(bool, serialize, void *, size_t); FN(bool, unserialize, const void *, size_t); FN(void, deinit, void);
  set_environment(environment); set_video_refresh(video); set_audio_sample(audioOne); set_audio_sample_batch(audioBatch); set_input_poll(poll); set_input_state(input);
  init();
  struct game_info g = { argv[2], NULL, 0, NULL };
  if (!load_game(&g)) { say("{\"error\":\"The arcade emulator could not load this game\"}"); return 1; }
  struct av_info av = { 0 }; get_system_av_info(&av);
  for (unsigned p = 0; p < 2; p++) set_controller_port_device(p, gun ? DEV_LIGHTGUN : DEV_JOYPAD);
  double fps = av.timing.fps > 10 ? av.timing.fps : 60, step = 1 / fps, next = now(), mark = next, worked = 0; int frames = 0;
  say("{\"rate\":%d,\"fps\":%.3f}", (int)(av.timing.rate + 0.5), fps); shape(&av.geometry);
  while (!eof) {
    if (again) { again = 0; reset(); }
    if (keep) { const char *m = keep == 1 ? stateSave(argv[6], serialize_size(), serialize) : stateLoad(argv[6], unserialize); keep = 0; say("{\"note\":\"%s\"}", m); }
    double t = now(); run();
    if (sndLen) { out(2, snd, sndLen * 2); sndLen = 0; }
    if (fresh) { fresh = false; picture(); }
    worked += now() - t;
    if (++frames == 120) { t = now(); say("{\"ran\":%.1f,\"load\":%.2f}", frames / (t - mark), worked / frames / step); mark = t; worked = 0; frames = 0; }
    next += step; t = now();
    if (next > t) sleepUntil(next); else if (t - next > 0.1) next = t; // too slow to keep up: carry on from here
  }
  unload_game(); deinit();
  return 0;
}
