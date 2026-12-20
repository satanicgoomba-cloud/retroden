// Where everything stands, per era. The classic room and each era room have their own floor plan, main TV and shelves.
// Room: x -4 (west) … 4 (east), z -3.5 (north) … 3.5 (south). Angles in degrees: 0 faces south, 90 east, 180 north, -90 west.
// A package room picks one with "layout": "90s"; without it, a room whose key is in here uses that plan.
export const LAYOUTS = {
  classic: {
    spawn: [0, -0.35, 180],
    stands: [[0, -3.07, 0, 3.7, 0.5, 0.85]],                                  // low TV stands: x, z, angle, width, height, depth
    tables: [[-3.4, 0.35, 90, 0.8, 0.55, 0.55, '#5b3a1e'], [-3.05, 2.85, 135, 0.9, 0.6, 0.75, '#3b2717']],
    couch: [0, 1.75, 0], coffee: [0, 0.55, 0], lamp: [-1.4, 2.6], turntable: [1.7, 3.22, 180], window: 'south',
    shelves: [[3.83, -2.6, -90], [3.83, -1.1, -90], [3.83, 0.4, -90], [3.83, 1.9, -90]],
    shelfLights: [[2.4, -0.4], [2.6, 2.4]],
    posters: [[-1.6, 1.85, -3.49, 0], [1.6, 1.9, -3.49, 0], [-3.99, 1.7, -2.2, 90], [-3.99, 1.75, 1.4, 90], [0.6, 1.7, 3.49, 180], [2.9, 1.75, 3.49, 180], [0, 2.05, -3.49, 0]],
    tvs: [['wood83', -1.35, 0.5, -3.2, 0], ['black94', -0.2, 0.5, -3.18, 0], ['panel16', 1.15, 0.5, -3.3, 0], ['console58', -3.62, 0, -1.4, 90], ['portable74', -3.5, 0.55, 0.25, 90], ['silver03', -3.156, 0.6, 2.956, 135]],
    consoles: [[-1.35, 0.5, -2.78, 0], [-0.2, 0.5, -2.75, 0], [1.15, 0.5, -2.85, 0], [-3.32, 0, -0.85, 90], [-3.42, 0.55, 0.58, 90], [-2.859, 0.6, 2.659, 135]],
    cabinets: [[2.9, -2.95, 0], [2.05, -2.95, 0], [1.2, -2.95, 0]],
  },
  // conversation pit: sofas in a ring around the giant wooden console, shelves on both side walls
  '70s': {
    spawn: [0, -0.5, 180],
    stands: [[-1.86, -3.2, 0, 1.66, 0.45, 0.5], [1.98, -3.2, 0, 1.9, 0.45, 0.5]],
    tables: [[3.35, -3.05, 0, 0.8, 0.55, 0.55, '#5b3a1e'], [-3.05, 2.85, 135, 0.9, 0.6, 0.75, '#3b2717']],
    coffee: [0, 0.75, 0], lamp: [-2.25, 3.2], turntable: [1.25, 3.22, 180], window: 'south',
    shelves: [[-3.83, -0.35, 90], [-3.83, 1.15, 90], [3.83, -1.7, -90], [3.83, -0.2, -90]],
    shelfLights: [[2.4, -0.9], [-2.4, 0.4]],
    posters: [[-2.2, 1.8, -3.49, 0], [2.2, 1.8, -3.49, 0], [0.4, 1.75, 3.49, 180]],
    tvs: [['grand75', 0, 0, -3.15, 0], ['console58', -3.38, 0, -2.3, 62], ['portable74', -3.15, 0.6, 2.95, 135]],
    consoles: [[-1.32, 0.45, -3.15, 0], [1.36, 0.45, -3.15, 0], [-1.87, 0.45, -3.15, 0], [1.96, 0.45, -3.15, 0], [-2.41, 0.45, -3.15, 0], [-2.86, 0.6, 2.66, 135], [2.58, 0.45, -3.15, 0]],
    cabinets: [], // no room for one: arcade games play on a TV here
    decor: {
      '70s-egg-chair': [3.3, 0, 3.0, 225], '70s-hifi-credenza': [3.74, 0, 1.5, -90], '70s-lava-lamp': [3.15, 0.55, -3.05, 0], '70s-mushroom-lamp': [3.5, 0.55, -3.05, 0],
      '70s-macrame-plant': [-3.5, 1.9, -3.2, 0], '70s-console-tv': false, // the real main TV stands here instead
    },
  },
  // arcade den turned sideways: projection big screen on the east wall, the library along the north wall, cabinets on the west
  '80s': {
    spawn: [-1.25, 0.2, 90],
    stands: [[3.7, -1.65, -90, 1.8, 0.5, 0.55], [3.7, 1.8, -90, 1.4, 0.5, 0.55], [1.95, 3.07, 180, 1.9, 0.5, 0.8]],
    tables: [], coffee: [2.15, 0.2, 90], lamp: [-3.5, 2.95], turntable: [-3.72, 1.2, 90], window: 'south',
    shelves: [[-2.2, -3.33, 0], [-0.7, -3.33, 0], [0.8, -3.33, 0], [2.3, -3.33, 0]],
    shelfLights: [[0.8, -1.9], [-1.4, -1.9]],
    posters: [[-3.99, 1.75, 1.2, 90], [3.99, 1.75, -1.9, -90], [1.9, 1.8, 3.49, 180]],
    tvs: [['proj87', 3.64, 0, 0.2, -90], ['wood83', 2.4, 0.5, 3.18, 180], ['portable74', 1.45, 0.5, 3.22, 180]],
    consoles: [[3.66, 0.5, -1.05, -90], [3.66, 0.5, 1.45, -90], [3.66, 0.5, -1.65, -90], [3.66, 0.5, 2.1, -90], [3.66, 0.5, -2.25, -90], [2.4, 0.5, 2.82, 180], [1.45, 0.5, 2.85, 180]],
    cabinets: [[-3.5, -1.3, 90], [-3.5, -0.45, 90]],
    decor: {
      '80s-lacquer-sofa': [0.55, 0, 0.2, 90], '80s-memphis-table': [0.9, 0, -1.35, 0], '80s-arcade-cabinet': [-3.5, 0, -2.3, 90], '80s-neon-palm-sign': [-3.97, 1.75, -0.85, 90],
      '80s-glass-tv-stand': [-0.1, 0, 3.3, 180], '80s-boombox': [-0.1, 0.85, 3.3, 180], '80s-skateboard': [-2.85, 0, 3.36, 180],
    },
  },
  // hangout: a giant box TV on the west wall, futon facing it, a second TV corner to the east, the library along the south wall
  '90s': {
    spawn: [0.75, -0.3, -90],
    stands: [[-3.7, 1.7, 90, 1.9, 0.45, 0.55], [3.55, -0.25, -90, 2.5, 0.5, 0.85]],
    tables: [[3.1, -2.8, -45, 0.9, 0.6, 0.75, '#3b2717'], [3.65, 1.75, -90, 0.7, 0.55, 0.5, '#5b3a1e']],
    coffee: [-1.75, -0.3, 90], remote: [-1.92, -0.66, 108], lamp: [-3.6, 3.05], turntable: [0.95, -3.22, 0], window: 'north',
    shelves: [[-1.9, 3.33, 180], [-0.4, 3.33, 180], [1.1, 3.33, 180], [2.6, 3.33, 180]],
    shelfLights: [[1.3, 1.9], [-1.3, 1.9]],
    posters: [[3.99, 1.85, -0.3, -90], [-2.4, 1.8, -3.49, 0]],
    tvs: [['giant96', -3.44, 0, -0.3, 90], ['black94', 3.62, 0.5, -0.9, -90], ['silver03', 3.66, 0.5, 0.4, -90], ['wood83', 3.2, 0.6, -2.9, -45]],
    consoles: [[-1.75, 0.42, -0.6, 90], [-3.6, 0.45, 1.1, 90], [3.22, 0.5, -0.9, -90], [3.22, 0.5, 0.4, -90], [-3.6, 0.45, 1.7, 90], [2.92, 0.6, -2.62, -45], [-1.75, 0.42, 0.02, 90], [-3.6, 0.45, 2.3, 90]],
    cabinets: [[3.5, 2.5, -90]],
    decor: {
      '90s-flannel-futon': [-0.35, 0, -0.3, -90], '90s-beanbag': [-1.55, 0, 1.6, 230], '90s-inflatable-chair': [-1.4, 0, -2.1, -60], '90s-entertainment-centre': [-3.7, 0, -2.3, 90],
      '90s-cd-crate': [-2.75, 0, -3.2, 0], '90s-clear-phone': [3.62, 0.55, 1.75, -90], '90s-guitar': [-0.75, 0, -3.3, 0],
    },
    decorPosters: { '90s-static-moth': [-1.2, 1.75, -3.485, 0] },
  },
  // shooting gallery: a counter with the guns in front of one giant TV, the light gun games on the west wall
  lightgun: {
    spawn: [0, 0.9, 180],
    stands: [[-1.98, -3.2, 0, 1.9, 0.45, 0.5], [1.98, -3.2, 0, 1.9, 0.45, 0.5], [-3.55, 2.3, 90, 1.3, 0.5, 0.6]],
    tables: [[0, -0.95, 0, 2.3, 0.82, 0.36, '#6e2018']],
    coffee: [2.6, 1.5, 0], lamp: [3.5, 3.0], turntable: [1.0, 3.22, 180], window: 'south',
    shelves: [[-3.83, -1.5, 90], [-3.83, 0.0, 90]],
    shelfLights: [[-2.5, -0.7], [2.4, -0.6]],
    posters: [],
    tvs: [['giant96', 0, 0, -2.94, 0], ['black94', -3.55, 0.5, 2.3, 90]],
    consoles: [[-1.45, 0.45, -3.15, 0], [1.45, 0.45, -3.15, 0], [-2.05, 0.45, -3.15, 0], [2.05, 0.45, -3.15, 0], [-2.62, 0.45, -3.15, 0], [2.62, 0.45, -3.15, 0]],
    cabinets: [[3.5, 2.3, -90]],
    guns: [[-0.4, 0.82, -0.95, 12], [0.4, 0.82, -0.95, -12]],
  },
};
export function layoutFor(style) {
  const key = style ? style.layout || style.id.split(':').pop() : 'classic';
  return LAYOUTS[key] || LAYOUTS.classic;
}
