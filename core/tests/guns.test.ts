import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { generateCharacter } from '../src/core/character';
import { clipCategory } from '../src/core/categories';
import { handWeaponFrame } from '../src/core/hold';
import { norm, qMul, qRotate, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';
import { exportGlb } from '../src/export/gltf';
import { parseGlb } from '../src/rigger/glb';
import { WEAPON_ARCHETYPES, type WeaponArchetype } from '../src/weapons/badgun';

const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const CASES: [StyleId, WeaponArchetype, string, number][] = [
  ...WEAPON_ARCHETYPES.flatMap((a) => [1, 2].map((seed) => ['realistic', a, seed === 1 ? 'modern' : 'ww2', seed] as [StyleId, WeaponArchetype, string, number])),
  // a lever rifle, a revolver, a pistol with neither magazine nor cylinder, one that breaks open
  ['realistic', 'rifle', 'steampunk', 3], ['realistic', 'pistol', 'modern', 2], ['realistic', 'pistol', 'scrap', 1], ['realistic', 'pistol', 'steampunk', 3],
  ...(['chibi', 'blocky', 'pixel'] as StyleId[]).flatMap((s) => (['rifle', 'pistol', 'shotgun'] as WeaponArchetype[]).map((a) => [s, a, 'modern', 1] as [StyleId, WeaponArchetype, string, number])),
];
const seen = new Set<string>();

for (const [style, archetype, look, seed] of CASES)
  describe(`using a gun: ${style}, ${look} ${archetype} ${seed}`, () => {
    const rc = randomRecipe(3, style, 'soldier', 'human');
    rc.weapon = { archetype, style: look, seed };
    const ch = generateCharacter(rc);
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const arm = sk.dims.upperArmLen + sk.dims.foreArmLen;
    const P = archetype === 'pistol' ? 'Pistol' : 'Rifle';
    const hold = ch.weapon!.hold;
    const mine = ch.clips.filter((c) => /^(Rifle|Pistol)(Fire|FireAuto|Reload|Jam|Butt)$/.test(c.name));
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const main = sk.bones.map((b, i) => [b.name, i] as const).filter(([n]) => n !== 'Root' && !/Index|Middle|Ring|Little|Thumb/.test(n));
    const fr = handWeaponFrame(sk, -1);
    const gunAt = (w: ReturnType<typeof worldPose>) => {
      const i = sk.index.RightHand;
      const rot = qMul(w.rot[i], fr.rot);
      return { rot, pos: w.pos[i].map((v, k) => v + qRotate(w.rot[i], fr.offset)[k]) as V3 };
    };
    /** a point on the gun, in the world */
    const onGun = (w: ReturnType<typeof worldPose>, p: V3): V3 => { const g = gunAt(w); return qRotate(g.rot, p).map((v, k) => v + g.pos[k]) as V3; };
    const palm = (w: ReturnType<typeof worldPose>): V3 => {
      const i = sk.index.LeftHand;
      const f = qRotate(w.rot[i], norm([sk.dims.armDir[0], sk.dims.armDir[1], 0]));
      return w.pos[i].map((v, k) => v + f[k] * 0.4 * sk.dims.handLen) as V3;
    };

    it('the set is there', () => {
      const want = P === 'Pistol' ? ['PistolFire', 'PistolReload', 'PistolJam'] : ['RifleFire', 'RifleReload', ...(archetype === 'crossbow' ? [] : ['RifleJam']), 'RifleButt'];
      for (const n of want) {
        expect(clip(n), n).toBeTruthy();
        expect(clipCategory(n), n).toBe('weapons');
      }
      for (const c of mine) seen.add(c.name);
    });

    it('starts and ends in the aim, exactly; loops close', () => {
      const a = worldPose(sk, clip(`${P}Aim`).sample(0)).pos;
      for (const c of mine) {
        const [s, e] = [0, c.duration].map((t) => worldPose(sk, c.sample(t)).pos);
        for (const [b, j] of main) {
          if (c.loop) expect.soft(dist(s[j], e[j]), `${c.name} seam ${b}`).toBeLessThan(0.006 * L);
          else for (const p of [s, e]) expect.soft(dist(p[j], a[j]), `${c.name} ${b}`).toBeLessThan(0.006 * L);
        }
      }
    });

    it('nothing pops, feet stay put', () => {
      for (const c of mine) {
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => worldPose(sk, c.sample((i / N) * c.duration)).pos);
        for (const foot of ['LeftFoot', 'RightFoot']) for (const p of f) expect.soft(dist(p[sk.index[foot]], f[0][sk.index[foot]]), `${c.name} ${foot}`).toBeLessThan(0.02 * L);
        for (let i = 1; i < N; i++)
          for (const [b, j] of main) {
            // a shot and a butt strike are meant to be sudden
            const limit = /Hand|Arm/.test(b) ? (/Fire|Butt/.test(c.name) ? 0.3 : 0.2) * arm : 0.07 * L;
            const a = [0, 1, 2].map((k) => f[i + 1][j][k] - 2 * f[i][j][k] + f[i - 1][j][k]);
            expect.soft(Math.hypot(...a), `${c.name} ${b} at ${(i / 60).toFixed(2)}`).toBeLessThan(limit);
          }
      }
    });

    it('the left hand is on the magazine when the gun moves it', () => {
      const c = clip(`${P}Reload`);
      // (no magazine: rounds go in one by one; breaking open and crossbows have their own moments)
      if (hold.reload?.events.magOut === undefined) return void expect(c.info!.magOut).toBeUndefined();
      const m = hold.parts!.Magazine;
      for (const k of ['magOut', 'magIn']) {
        const t = Number(c.info![k]);
        const w = worldPose(sk, c.sample(t));
        // anywhere along the magazine, as far as it has come out
        const reachIt = Math.min(...[0, 0.05, 0.1, 0.15, 0.2, 0.25].flatMap((s) => [-s, s].map((y) => dist(palm(w), onGun(w, [m[0], m[1] + y, m[2] - (P === 'Pistol' ? Math.abs(y) * 0.4 : 0)])))));
        expect.soft(reachIt, `${k} at ${t.toFixed(2)}`).toBeLessThan(0.055 + 0.4 * sk.dims.handLen);
      }
      // and the body's clock and the weapon's agree
      const start = Number(c.info!.weaponStart);
      const rate = Number(c.info!.weaponRate);
      expect((Number(c.info!.magIn) - start) * rate).toBeCloseTo(hold.reload!.events.magIn, 3);
      expect(start + hold.reload!.duration / rate, 'the weapon finishes first').toBeLessThanOrEqual(c.duration + 0.02);
    });

    it('the left arm never goes through the chest', () => {
      const uc = sk.index.UpperChest;
      /** how far in front of the bare chest's surface the middle of the forearm and hand is, where they cross it */
      const gaps = (c: Clip, t: number) => {
        const w = worldPose(sk, c.sample(t));
        const q = w.rot[uc];
        const [e, h] = [w.pos[sk.index.LeftLowerArm], w.pos[sk.index.LeftHand]];
        return [0.35, 0.6, 0.85, 1].map((k) => {
          const l = qRotate([-q[0], -q[1], -q[2], q[3]], e.map((v, a) => v + (h[a] - v) * k - w.pos[uc][a]) as V3);
          // (only what is in front of the ribs, between the arms)
          if (Math.abs(l[0]) > 0.7 * sk.dims.chestHW || l[1] < -0.25 * L || l[1] > 0.2 * L) return Infinity;
          return l[2] - sk.dims.chestHD;
        });
      };
      // short arms and a short gun hold it close in the aim itself: no closer than that
      const aim = Math.min(...gaps(clip(`${P}Aim`), 0));
      for (const c of mine) for (let t = 0; t <= c.duration; t += 0.03) expect.soft(Math.min(...gaps(c, t)), `${c.name} at ${t.toFixed(2)}`).toBeGreaterThan(Math.min(style === 'chibi' ? 0 : 0.5 * sk.dims.wristR, aim - 0.01));
    });

    it('the gun never goes through the head', () => {
      const i = sk.index.Head;
      const c0: V3 = [0, sk.dims.chinY + 0.5 * sk.dims.headH - sk.bones[i].world[1], 0];
      const r: V3 = [sk.dims.headHW, sk.dims.headH * 0.5, sk.dims.headHD].map((x) => x * 0.8) as V3;
      const inside = (n: string, t: number) => {
        const w = worldPose(sk, clip(n).sample(t));
        const q = w.rot[i];
        const centre = qRotate(q, c0).map((v, k) => v + w.pos[i][k]);
        const [a, b] = [onGun(w, hold.shoulder ?? [0, 0.05, -0.04]), onGun(w, hold.muzzle ?? [0, 0.05, 0.3])];
        let worst = Infinity;
        for (let s = 0; s <= 20; s++) {
          const p = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * s) / 20 - centre[k]) as V3;
          const l = qRotate([-q[0], -q[1], -q[2], q[3]], p);
          worst = Math.min(worst, Math.hypot(l[0] / r[0], l[1] / r[1], l[2] / r[2]));
        }
        return worst;
      };
      const aim = inside(`${P}Aim`, 0);
      // (a big head already touches the stock in the aim itself: no worse than that)
      for (const c of mine) for (let t = 0; t <= c.duration; t += 0.04) expect.soft(inside(c.name, t), `${c.name} at ${t.toFixed(2)}`).toBeGreaterThan(Math.min(0.98, aim - 0.12));
    });
  });

describe('guns in the export', () => {
  it('go out with the weapon and its own clips, with the times in the extras', () => {
    const rc = randomRecipe(3, 'realistic', 'soldier', 'human');
    rc.weapon = { archetype: 'rifle', style: 'modern', seed: 1, embed: true };
    rc.mesh.upperLayers = true;
    const g = parseGlb(exportGlb(generateCharacter(rc)));
    const names = g.json.animations.map((a: { name: string }) => a.name);
    for (const n of ['RifleFire', 'RifleFireAuto', 'RifleReload', 'RifleJam', 'RifleButt', 'Upper_RifleReload', 'Weapon_Reload', 'Weapon_Fire']) expect(names, n).toContain(n);
    const x = g.json.animations.find((a: { name: string }) => a.name === 'RifleReload');
    expect(JSON.stringify(x.extras)).toContain('magOut');
  }, 60_000);
  it('full auto only for guns that have it', () => expect(seen.has('RifleFireAuto')).toBe(true));
});
