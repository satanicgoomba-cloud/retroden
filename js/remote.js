// The TV remote: an original late-80s brick. Point it at a TV; it lies on the coffee table.
import * as THREE from 'three';
import * as M from './models.js';

/** Lies flat, its front end toward -Z. */
export function makeRemote() {
  const group = new THREE.Group();
  const shell = M.mat(0x1b1c20, { roughness: 0.55 }), face = M.mat(0x2c2e35, { roughness: 0.7 }), grey = M.mat(0xb9bcc4, { roughness: 0.5 }), key = M.mat(0x53565f, { roughness: 0.6 });
  M.rbox(0.052, 0.02, 0.185, 0.005, shell, 0, 0.0105, 0, group);
  M.box(0.044, 0.0015, 0.168, face, 0, 0.0207, 0.002, group);
  const eye = M.rbox(0.03, 0.011, 0.005, 0.002, M.mat(0x240406, { roughness: 0.1 }), 0, 0.0115, -0.093, group); eye.name = 'eye';
  const led = M.box(0.004, 0.0015, 0.004, M.mat(0x300404, { emissive: 0xff2818, emissiveIntensity: 0 }), 0.015, 0.0218, -0.076, group); led.name = 'led';
  M.rbox(0.011, 0.004, 0.008, 0.002, M.mat(0xc8281e, { roughness: 0.5 }), -0.013, 0.0225, -0.072, group); // on/off
  for (let i = 0; i < 12; i++) M.rbox(0.0095, 0.0035, 0.007, 0.0015, key, -0.013 + (i % 3) * 0.013, 0.0222, -0.052 + Math.floor(i / 3) * 0.0125, group);
  for (const [x, c] of [[-0.0095, grey], [0.0095, M.mat(0xe0a020, { roughness: 0.5 })]]) for (const z of [0.018, 0.036]) M.rbox(0.013, 0.0045, 0.013, 0.002, c, x, 0.0226, z, group); // volume and channel rockers
  const t = M.canvasTex(256, 96, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#d7dae0'; g.textAlign = 'center'; g.font = 'bold 26px Helvetica, Arial, sans-serif'; g.fillText('VOL      CH', w / 2, 28);
    g.fillStyle = '#e0a020'; g.font = 'italic 900 40px Helvetica, Arial, sans-serif'; g.fillText('RetroDen', w / 2, 80);
  }, 'remote-print');
  const print = new THREE.Mesh(new THREE.PlaneGeometry(0.042, 0.0158), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.7 }));
  print.rotation.x = -Math.PI / 2; print.position.set(0, 0.0216, 0.06); group.add(print);
  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group, led, name: 'TV remote' };
}
