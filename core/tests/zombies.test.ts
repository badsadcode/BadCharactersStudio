import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { clipCategory } from '../src/core/categories';
import { generateCharacter } from '../src/core/character';
import { qRotate, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';
import { exportGlb } from '../src/export/gltf';

const LOOPS = ['ZombieIdle', 'ZombieShambleDrag', 'ZombieShambleHunched', 'BatReady'];
const ZOMBIE = ['ZombieLunge', 'ZombieGrabBite', 'ZombieStagger'];
const SHOTS = [...ZOMBIE, 'BatSwing', 'Shove', 'Stomp'];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const style of ['realistic', 'chibi', 'blocky', 'pixel'] as StyleId[])
  describe(`zombie fight set: ${style}`, () => {
    const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const at = (n: string, t: number) => worldPose(sk, clip(n).sample(t));
    const feet = ['LeftToes', 'RightToes'].map((b) => sk.index[b]);
    const rest = worldPose(sk, { rot: {}, hips: [0, 0, 0] });
    const restToe = worldPose(sk, { rot: {}, hips: [0, 0, 0] }).pos[feet[0]][1];

    it('every clip exists, in its category', () => {
      for (const n of [...LOOPS, ...SHOTS]) {
        expect(clip(n), n).toBeTruthy();
        expect(clipCategory(n), n).toBe(n.startsWith('Zombie') ? 'zombies' : 'combat');
      }
    });

    it('nothing pops: no joint jumps between frames, loops close without a seam', () => {
      for (const n of [...LOOPS, ...SHOTS]) {
        const c = clip(n);
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => at(n, (i / N) * c.duration).pos);
        if (c.loop) for (let b = 0; b < sk.bones.length; b++) expect(dist(f[0][b], f[N][b]), `${n} seam ${sk.bones[b].name}`).toBeLessThan(0.004 * L);
        // the change of speed from one 60th to the next: a pop shows up as a spike, however fast the swing
        const spike = n === 'BatSwing' ? (0.26 * (sk.dims.upperArmLen + sk.dims.foreArmLen)) / L : 0.07;
        for (let i = 1; i < N; i++)
          for (let b = 0; b < sk.bones.length; b++) {
            const a = [0, 1, 2].map((k) => f[i + 1][b][k] - 2 * f[i][b][k] + f[i - 1][b][k]);
            expect(Math.hypot(...a) / L, `${n} ${sk.bones[b].name} at ${(i / 60).toFixed(2)}`).toBeLessThan(spike);
          }
      }
    });

    it('feet never go through the floor, and one that carries weight does not slide', () => {
      for (const n of [...LOOPS, ...SHOTS]) {
        const c = clip(n);
        const speed = Number(c.info?.speed ?? 0);
        const dt = 1 / 60;
        let run = 0;
        for (let t = 0; t + dt < c.duration; t += dt) {
          const a = at(n, t).pos;
          for (const i of feet) expect(a[i][1] - restToe, `${n} toe at ${t.toFixed(2)}`).toBeGreaterThan(-0.012 * L);
          // of the toes and heels that are down, the stillest moves exactly with the ground (a dragged
          // foot may scrape along, the one standing may not)
          const spots = (time: number) => {
            const w = at(n, time);
            return ['Left', 'Right'].flatMap((s) => {
              const [f, toe] = [sk.index[`${s}Foot`], sk.index[`${s}Toes`]];
              const r = qRotate(w.rot[f], [0, restToe - rest.pos[f][1], -0.45 * (rest.pos[toe][2] - rest.pos[f][2])]);
              return [w.pos[toe], w.pos[f].map((v, k) => v + r[k])];
            });
          };
          const [A, B] = [spots(t), spots(t + dt)];
          const down = A.flatMap((p, i) => (p[1] - restToe < 0.006 * L && B[i][1] - restToe < 0.006 * L ? [Math.hypot(B[i][0] - p[0], B[i][2] - p[2] + speed * dt)] : []));
          if (!down.length) continue;
          const slip = Math.min(...down);
          // (the frame or two while the weight changes feet doesn't count)
          run = slip / dt / L > 0.1 ? run + 1 : 0;
          expect(run, `${n} slides at ${t.toFixed(2)}`).toBeLessThan(3);
        }
      }
    });

    it('zombie one-shots start and end in the idle (moved by their travel), the bat swing in its stance', () => {
      for (const [n, base] of [...ZOMBIE.map((z) => [z, 'ZombieIdle']), ['BatSwing', 'BatReady']]) {
        const b = at(base, 0).pos;
        const tr = clip(n).travel ?? [0, 0, 0];
        for (const t of [0, clip(n).duration]) {
          const p = at(n, t).pos;
          // BatReady's hands drift about: close is enough there
          const tol = (n === 'BatSwing' ? 0.06 : 0.02) * L;
          p.forEach((q, i) => i > 0 && expect(dist(q, t ? [b[i][0] + tr[0], b[i][1] + tr[1], b[i][2] + tr[2]] : b[i]), `${n} t=${t} ${sk.bones[i].name}`).toBeLessThan(tol));
        }
      }
    });

    it('the bat stays in both hands and crosses in front at head height', () => {
      const c = clip('BatSwing');
      const tip = (t: number) => {
        const w = at('BatSwing', t);
        const l = w.pos[sk.index.LeftHand];
        const r = w.pos[sk.index.RightHand];
        return { l, r, gap: dist(l, r), w };
      };
      for (let t = 0; t <= c.duration; t += 0.04) expect(tip(t).gap, `hands at ${t.toFixed(2)}`).toBeLessThan(Math.max(0.3 * L, 3.2 * sk.dims.handLen));
      const h = tip(Number(c.info!.hitTime));
      const chest = h.w.pos[sk.index.UpperChest];
      expect(h.r[2] - chest[2], 'reaches forward').toBeGreaterThan(0.2 * L);
      expect(h.r[1], 'above the chest').toBeGreaterThan(chest[1]);
    });

    it('the bite reaches the victim: teeth at the neck while the hands hold on', () => {
      const c = clip('ZombieGrabBite');
      const t = Number(c.info!.biteTime);
      const w = at('ZombieGrabBite', t);
      const hi = sk.index.Head;
      const r = qRotate(w.rot[hi], [0, 0, sk.dims.headHD]);
      const mouth = w.pos[hi].map((v, i) => v + r[i]) as V3;
      const hands = (w.pos[sk.index.LeftHand][2] + w.pos[sk.index.RightHand][2]) / 2;
      expect(Math.abs(mouth[2] - Number(c.info!.victimZ)), 'mouth to victim').toBeLessThan(0.35 * L);
      expect(hands, 'hands out front').toBeGreaterThan(w.pos[sk.index.UpperChest][2] + 0.05 * L);
    });

    it('the stomp comes down where it says, after the knee comes up', () => {
      const c = clip('Stomp');
      const toe = sk.index.RightToes;
      const hit = at('Stomp', Number(c.info!.hitTime)).pos[toe];
      let top = 0;
      for (let t = 0; t < 0.7; t += 0.02) top = Math.max(top, at('Stomp', t).pos[toe][1]);
      expect(top).toBeGreaterThan(0.4 * L);
      expect(hit[1] - restToe).toBeLessThan(0.14 * L);
    });

    if (style === 'realistic')
      it('exports, bat and all', () => {
        const rc = randomRecipe(6, 'realistic', 'casual', 'human');
        rc.outfit.prop = { ...rc.outfit.prop, id: 'bat' };
        rc.mesh.exportProps = true;
        expect(exportGlb(generateCharacter(rc)).length).toBeGreaterThan(10000);
      }, 60_000);
  });
