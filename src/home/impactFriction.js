// cannon-es add-on: friction that grows with how hard things hit.
//
// cannon-es gives every contact point the same friction cap (friction × weight), however hard
// the point is pressed. When a real die lands while moving, its edge is pressed far harder
// than its weight for that instant, so the edge catches and the die tips over and tumbles on.
// With the fixed cap it skates along like a puck instead. So after each step's contacts are
// found, every contact point's cap is raised by friction × the impulse its impact needs,
// estimated from how fast the two surfaces close at that point. Resting and sliding contacts
// keep the plain cap.

import * as CANNON from "cannon-es";

const MIN_CLOSING = 0.3; // closing speeds below this (resting contact) get no extra friction
const _a = new CANNON.Vec3();
const _b = new CANNON.Vec3();
const _rxn = new CANNON.Vec3();
const _tmp = new CANNON.Vec3();

export function useImpactFriction(world) {
  const np = world.narrowphase;
  const makeFriction = np.createFrictionEquationsFromContact.bind(np);
  np.createFrictionEquationsFromContact = (contact, out) => {
    const made = makeFriction(contact, out);
    if (made) out[out.length - 1].contact = out[out.length - 2].contact = contact;
    return made;
  };
  const getContacts = np.getContacts.bind(np);
  np.getContacts = (p1, p2, w, contacts, oldContacts, frictions, pool) => {
    getContacts(p1, p2, w, contacts, oldContacts, frictions, pool);
    for (const f of frictions) {
      const c = f.contact;
      const closing = c ? closingSpeed(c) - MIN_CLOSING : 0;
      if (closing <= 0) continue;
      const give = inverseMassAt(c.bi, c.ri, c.ni) + inverseMassAt(c.bj, c.rj, c.ni);
      const material = world.getContactMaterial(c.bi.material, c.bj.material) || world.defaultContactMaterial;
      f.maxForce += (material.friction * (1 + c.restitution) * closing) / give;
      f.minForce = -f.maxForce;
    }
  };
}

// How fast the two bodies' surfaces approach each other at a contact point
function closingSpeed(c) {
  c.bi.angularVelocity.cross(c.ri, _a);
  _a.vadd(c.bi.velocity, _a);
  c.bj.angularVelocity.cross(c.rj, _b);
  _b.vadd(c.bj.velocity, _b);
  _a.vsub(_b, _a);
  return _a.dot(c.ni); // ni points from body i into body j
}

// How easily a body gives way when pushed along n at r (from its center): 1 / effective mass
function inverseMassAt(body, r, n) {
  if (!body.invMass) return 0;
  r.cross(n, _rxn);
  body.invInertiaWorld.vmult(_rxn, _tmp);
  _tmp.cross(r, _tmp);
  return body.invMass + _tmp.dot(n);
}
