import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { clipCategory } from '../src/core/categories';
import { generateCharacter } from '../src/core/character';
import { qRotate, qy, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';
import { exportGlb } from '../src/export/gltf';

const FIGHT = ['OneHandSwing', 'OneHandOverhead', 'OneHandTired', 'KnifeStab', 'GroundFinish', 'BreakFree', 'Bitten', 'StealthKill'];
const OPEN = ['WindowSashOpen', 'WindowSashClose', 'WindowHingeOpen', 'WindowHingeClose', 'SlideDoorOpen', 'SlideDoorClose'];
const REST = ['RestSitDown', 'RestIdle', 'RestStandUp'];
const FENCE = ['FenceVault', 'FenceVaultRun'];
const ZOMBIE = ['ZombieGrabFail', 'ZombieStealthKilled'];
const ALL = [...FIGHT, ...OPEN, ...REST, ...FENCE, ...ZOMBIE];
/** clip, what it follows, what it leads into */
const CHAIN: [string, string, string][] = [
  ...[...FIGHT, ...OPEN, 'FenceVault'].map((n) => [n, 'Idle', 'Idle'] as [string, string, string]),
  ['FenceVaultRun', 'Sprint', 'Sprint'],
  ['RestSitDown', 'Idle', 'RestIdle'],
  ['RestStandUp', 'RestIdle', 'Idle'],
  ['ZombieGrabFail', 'ZombieIdle', 'ZombieIdle'],
  ['ZombieStealthKilled', 'ZombieIdle', 'ZombieDormant'],
];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const style of ['realistic', 'chibi', 'blocky', 'pixel'] as StyleId[])
  describe(`the survivor: ${style}`, () => {
    const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const arm = sk.dims.upperArmLen + sk.dims.foreArmLen;
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const at = (n: string, t: number) => worldPose(sk, clip(n).sample(t));
    const info = (n: string, k: string) => Number(clip(n).info![k]);
    const main = sk.bones.map((b, i) => [b.name, i] as const).filter(([n]) => n !== 'Root' && !/Index|Middle|Ring|Little|Thumb/.test(n));

    it('every clip exists, in its category', () => {
      for (const [list, cat] of [[FIGHT, 'combat'], [OPEN, 'carry'], [REST, 'everyday'], [FENCE, 'traverse'], [ZOMBIE, 'zombies']] as const) for (const n of list) expect(clipCategory(clip(n).name), n).toBe(cat);
    });

    it('nothing pops, loops close without a seam', () => {
      for (const n of ALL) {
        const c = clip(n);
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => at(n, (i / N) * c.duration).pos);
        if (c.loop) for (const [b, j] of main) expect.soft(dist(f[0][j], f[N][j]), `${n} seam ${b}`).toBeLessThan(0.004 * L);
        for (let i = 1; i < N; i++)
          for (const [b, j] of main) {
            // a swung arm (and a knife) really does change speed that fast
            const armed = /Hand|LowerArm/.test(b) && /^(OneHand|Knife|Ground|Stealth)/.test(n);
            const spike = armed ? (0.45 * arm) / L : n === 'FenceVaultRun' ? 0.23 : n === 'ZombieStealthKilled' ? 0.16 : /^(FenceVault|ZombieGrabFail)$/.test(n) ? 0.13 : 0.1;
            const a = [0, 1, 2].map((k) => f[i + 1][j][k] - 2 * f[i][j][k] + f[i - 1][j][k]);
            expect.soft(Math.hypot(...a) / L, `${n} ${b} at ${(i / 60).toFixed(2)}`).toBeLessThan(spike);
          }
      }
    });

    it('nothing goes through the floor', () => {
      for (const n of ALL)
        for (let i = 0, N = 120; i <= N; i++) {
          const t = (i / N) * clip(n).duration;
          const w = at(n, t);
          for (const [b, j] of main) expect.soft(w.pos[j][1], `${n} ${b} at ${t.toFixed(2)}`).toBeGreaterThan(n === 'FenceVaultRun' ? -0.045 * L : -0.03 * L);
        }
    });

    it('a foot that stands still stands still', () => {
      const toe = sk.bones[sk.index.LeftToes].world[1];
      for (const n of [...FIGHT, ...OPEN, 'RestSitDown', 'RestStandUp', 'ZombieGrabFail']) {
        let run = 0;
        for (let t = 0; t + 1 / 60 < clip(n).duration; t += 1 / 60) {
          const [a, b] = [at(n, t).pos, at(n, t + 1 / 60).pos];
          const down = ['LeftToes', 'RightToes'].map((f) => sk.index[f]).filter((i) => a[i][1] - toe < 0.01 * L);
          expect.soft(down.length, `${n} floats at ${t.toFixed(2)}`).toBeGreaterThan(0);
          const slip = Math.min(...down.map((i) => dist(a[i], b[i]))) * 60;
          // (the blend out of Idle's own stance lets a foot settle a centimetre)
          run = slip > 0.12 * L ? run + 1 : 0;
          expect.soft(run, `${n} slides at ${t.toFixed(2)}`).toBeLessThan(8);
        }
      }
    });

    it('clips hand over to each other without a jump', () => {
      for (const [n, from, to] of CHAIN) {
        const c = clip(n);
        const tr = c.travel ?? [0, 0, 0];
        // (the living Idle has its arms spread to clear the body afterwards)
        const tol = (n.startsWith('Zombie') ? 0.02 : 0.1) * L;
        const [s, a, e, b] = [at(n, 0).pos, at(from, 0).pos, at(n, c.duration).pos, at(to, 0).pos];
        for (const [bn, j] of main) {
          expect.soft(dist(s[j], a[j]), `${from} → ${n} ${bn}`).toBeLessThan(tol);
          expect.soft(dist(e[j], b[j].map((v, k) => v + tr[k])), `${n} → ${to} ${bn}`).toBeLessThan(tol);
        }
      }
    });

    it('both hands stay on the window and the door while they move', () => {
      const palm = (n: string, t: number, s: 'Left' | 'Right'): V3 => {
        const w = at(n, t);
        const i = sk.index[`${s}Hand`];
        const k = s === 'Left' ? 1 : -1;
        const f = qRotate(w.rot[i], [sk.dims.armDir[0] * k, sk.dims.armDir[1], 0]);
        return w.pos[i].map((v, a) => v + f[a] * 0.4 * sk.dims.handLen) as V3;
      };
      const z = info('WindowSashOpen', 'windowZ');
      const [a, b] = [info('WindowSashOpen', 'moveStart'), info('WindowSashOpen', 'moveEnd')];
      for (let t = a; t <= b; t += 0.05) for (const s of ['Left', 'Right'] as const) expect.soft(Math.abs(palm('WindowSashOpen', t, s)[2] - z), `sash ${s} at ${t.toFixed(2)}`).toBeLessThan(0.1 * L);
      expect(palm('WindowSashOpen', b, 'Left')[1] - palm('WindowSashOpen', a, 'Left')[1], 'it goes up').toBeGreaterThan(0.6 * arm);
      const [c, d] = [info('SlideDoorOpen', 'moveStart'), info('SlideDoorOpen', 'moveEnd')];
      expect(palm('SlideDoorOpen', d, 'Right')[0] - palm('SlideDoorOpen', c, 'Right')[0], 'it slides to the right').toBeLessThan(-0.4 * L);
      const swing = dist(palm('WindowHingeOpen', 0.85, 'Right'), palm('WindowHingeOpen', 1.5, 'Right'));
      expect(swing, 'the pane swings out').toBeGreaterThan(0.25 * L);
    });

    it('feet clear the fence, hands rest on it', () => {
      for (const n of FENCE) {
        const [z, h] = [info(n, 'fenceZ'), info(n, 'fenceHeight')];
        const N = 200;
        for (let i = 0; i < N; i++) {
          const [a, b] = [at(n, (i / N) * clip(n).duration).pos, at(n, ((i + 1) / N) * clip(n).duration).pos];
          for (const f of ['LeftToes', 'RightToes', 'LeftFoot', 'RightFoot', 'LeftLowerLeg', 'RightLowerLeg', 'Hips']) {
            const j = sk.index[f];
            if (a[j][2] < z && b[j][2] >= z) expect.soft(a[j][1], `${n} ${f} clears it`).toBeGreaterThan(h * 0.98);
          }
        }
      }
    });

    it('pairs meet: hands on the other body, the knife at the head', () => {
      // BreakFree faces the zombie: turn it round and put it where the zombie's clip says
      const other = (n: string, t: number, z: number, deg: number) => at(n, t).pos.map((p) => { const q = qRotate(qy((deg * Math.PI) / 180), p); return [q[0], q[1], q[2] + z] as V3; });
      for (const t of [0.55, 0.9, 1.3, 1.6]) {
        const z = at('ZombieGrabFail', t).pos;
        const p = other('BreakFree', t, info('ZombieGrabFail', 'victimZ'), 180);
        for (const s of ['Left', 'Right']) {
          const near = Math.min(...['LeftUpperArm', 'RightUpperArm', 'Neck'].map((b) => dist(z[sk.index[`${s}Hand`]], p[sk.index[b]])));
          expect.soft(near, `zombie ${s} hand on you at ${t}`).toBeLessThan(0.3 * L + sk.dims.handLen);
        }
      }
      const t = info('StealthKill', 'hitTime');
      const z = at('ZombieStealthKilled', t).pos[sk.index.Head];
      const k = other('StealthKill', t, info('ZombieStealthKilled', 'killerZ'), 0)[sk.index.RightHand];
      expect(dist(z, k), 'knife at the head').toBeLessThan(0.3 * L + sk.dims.headHW + sk.dims.headH * 0.5);
    });
  });

describe('one-handed weapons', () => {
  for (const id of ['hatchet', 'crowbar', 'knife', 'hammer'])
    it(`${id} builds and exports`, () => {
      const rc = randomRecipe(6, 'realistic', 'casual', 'human');
      rc.outfit.prop = { ...rc.outfit.prop, id };
      rc.mesh.exportProps = true;
      const ch = generateCharacter(rc);
      rc.mesh.exportProps = false;
      expect(ch.stats.triangles).toBeGreaterThan(generateCharacter(rc).stats.triangles + 20);
      expect(exportGlb(ch).length).toBeGreaterThan(10000);
    }, 60_000);
});
