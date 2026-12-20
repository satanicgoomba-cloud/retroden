// Furniture you can sit on: sofas, chairs and bean bags. Sitting lowers your eyes to that seat and keeps you there,
// while your hands still do everything: pick up a controller, the light gun or the remote, play, change channels.
import * as THREE from 'three';

const SEAT = /sofa|couch|futon|chair|bean-?bag|armchair|loveseat|bench|stool|recliner/i;
const _down = new THREE.Raycaster(), _v = new THREE.Vector3();
export const seats = [];
export const isSeat = (name) => SEAT.test(name || '');

/** obj: the furniture, standing in the room. front: the way it faces, in radians (0 = +z). */
export function addSeat(obj, name, front) {
  obj.updateMatrixWorld(true);
  const turn = new THREE.Matrix4().makeRotationY(-front), box = new THREE.Box3(), b = new THREE.Box3();
  obj.traverse((o) => { if (!o.isMesh) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box.union(b.copy(o.geometry.boundingBox).applyMatrix4(_m.multiplyMatrices(turn, o.matrixWorld))); });
  const seat = { obj, name, front, box };
  obj.userData.seat = seat; seats.push(seat);
  return seat;
}
const _m = new THREE.Matrix4();
export function seatOf(o) { while (o) { if (o.userData.seat) return o.userData.seat; o = o.parent; } return null; }

/** Where you sit when you pick this spot: eye position, the way you look, and where you stand when you get up. */
export function spotOn(seat, point, look) {
  const { box, front, obj } = seat, right = new THREE.Vector3(Math.cos(front), 0, -Math.sin(front)), fwd = new THREE.Vector3(Math.sin(front), 0, Math.cos(front));
  const w = box.max.x - box.min.x, d = box.max.z - box.min.z, mid = (box.min.x + box.max.x) / 2, room = Math.max(0, w / 2 - 0.5);
  const x = mid + Math.max(-room, Math.min(room, (point ? point.dot(right) : mid) - mid)), z = (box.min.z + box.max.z) / 2 + d * 0.06;
  const at = (a, b) => right.clone().multiplyScalar(a).addScaledVector(fwd, b);
  const eye = at(x, z);
  _down.set(_v.set(eye.x, 1.05, eye.z), new THREE.Vector3(0, -1, 0)); _down.far = 1;
  const hit = _down.intersectObject(obj, true)[0]?.point.y;
  eye.y = Math.max(1, Math.min(1.25, (hit > 0.15 && hit < 0.7 ? hit : 0.42) + 0.72));
  const stand = at(x, box.max.z + 0.28);
  // you look at the TV if it's roughly in front of the seat, otherwise straight ahead
  let dir = fwd; if (look) { const to = _v.subVectors(look, eye).setY(0).normalize(); if (to.dot(fwd) > 0.6) dir = to.clone(); }
  return { seat, eye, stand, yaw: Math.atan2(-dir.x, -dir.z) };
}
