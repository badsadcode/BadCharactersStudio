import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { clipCategory } from '../src/core/categories';
import { generateCharacter } from '../src/core/character';
import { qRotate, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';

const LOOPS = ['ZombieSprint', 'ZombieFeed', 'ZombieFeedOver', 'ZombieCrawl', 'CorpseDevoured'];
const SHOTS = ['ZombieFeedDown', 'ZombieFeedUp', 'ZombieSprintLeap', 'ZombieCrawlOnto', 'DeathDevoured'];
/** clip → what it follows, what it leads into */
const CHAIN: [string, string | undefined, string][] = [
  ['ZombieFeedDown', 'ZombieIdle', 'ZombieFeed'],
  ['ZombieFeedUp', 'ZombieFeed', 'ZombieIdle'],
  ['ZombieSprintLeap', 'ZombieSprint', 'ZombieFeedOver'],
  ['ZombieCrawlOnto', 'ZombieCrawl', 'ZombieFeedOver'],
  ['DeathDevoured', undefined, 'CorpseDevoured'],
];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const style of ['realistic', 'chibi', 'blocky', 'pixel'] as StyleId[])
  describe(`the horde: ${style}`, () => {
    const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const at = (n: string, t: number) => worldPose(sk, clip(n).sample(t));
    const info = (n: string, k: string) => Number(clip(n).info![k]);
    const mouth = (n: string, t: number): V3 => {
      const w = at(n, t);
      const i = sk.index.Head;
      const r = qRotate(w.rot[i], [0, sk.dims.chinY + 0.2 * sk.dims.headH - sk.bones[i].world[1], (sk.dims.headCZ ?? 0) - sk.bones[i].world[2] + sk.dims.headHD]);
      return w.pos[i].map((v, k) => v + r[k]) as V3;
    };

    it('every clip exists, in its category', () => {
      for (const n of [...LOOPS, ...SHOTS]) {
        expect(clip(n), n).toBeTruthy();
        expect(clipCategory(n), n).toBe(n.startsWith('Zombie') ? 'zombies' : 'death');
      }
    });

    it('nothing pops, loops close without a seam', () => {
      for (const n of [...LOOPS, ...SHOTS]) {
        const c = clip(n);
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => at(n, (i / N) * c.duration).pos);
        if (c.loop) for (let b = 0; b < sk.bones.length; b++) expect(dist(f[0][b], f[N][b]), `${n} seam ${sk.bones[b].name}`).toBeLessThan(0.004 * L);
        // a sprint's feet and knees dropping onto the floor change speed faster than a shamble does
        const spike = n === 'ZombieSprint' || n === 'ZombieSprintLeap' ? 0.17 : n === 'ZombieFeedDown' ? 0.12 : 0.08;
        for (let i = 1; i < N; i++)
          for (let b = 0; b < sk.bones.length; b++) {
            const a = [0, 1, 2].map((k) => f[i + 1][b][k] - 2 * f[i][b][k] + f[i - 1][b][k]);
            expect.soft(Math.hypot(...a) / L, `${n} ${sk.bones[b].name} at ${(i / 60).toFixed(2)}`).toBeLessThan(spike);
          }
      }
    });

    it('nothing goes through the floor', () => {
      const main = sk.bones.map((b, i) => [b.name, i] as const).filter(([n]) => n !== 'Root' && !/Index|Middle|Ring|Little|Thumb/.test(n));
      for (const n of [...LOOPS, ...SHOTS])
        for (let i = 0, N = 120; i <= N; i++) {
          const t = (i / N) * clip(n).duration;
          const w = at(n, t);
          for (const [b, j] of main) expect.soft(w.pos[j][1], `${n} ${b} at ${t.toFixed(2)}`).toBeGreaterThan(-0.015 * L);
        }
    });

    it('clips hand over to each other without a jump', () => {
      for (const [n, from, to] of CHAIN) {
        const c = clip(n);
        const tr = c.travel ?? [0, 0, 0];
        const same = (a: V3[], b: V3[], d: number[], what: string) => a.forEach((p, i) => i > 0 && expect.soft(dist(p, b[i].map((v, k) => v + d[k])), `${what} ${sk.bones[i].name}`).toBeLessThan(0.02 * L));
        if (from) same(at(n, 0).pos, at(from, 0).pos, [0, 0, 0], `${from} → ${n}`);
        same(at(n, c.duration).pos, at(to, 0).pos, tr, `${n} → ${to}`);
      }
    });

    it("a sprinter's foot on the ground does not skate", () => {
      const v = info('ZombieSprint', 'speed');
      const dt = 1 / 120;
      let run = 0;
      for (let t = 0; t + dt < clip('ZombieSprint').duration; t += dt) {
        const [a, b] = [at('ZombieSprint', t).pos, at('ZombieSprint', t + dt).pos];
        const rest = sk.bones[sk.index.LeftToes].world[1];
        const down = ['LeftToes', 'RightToes'].map((n) => sk.index[n]).filter((i) => Math.max(a[i][1], b[i][1]) - rest < 0.004 * L);
        if (!down.length) continue;
        const slip = Math.min(...down.map((i) => Math.hypot(b[i][0] - a[i][0], b[i][2] - a[i][2] + v * dt))) / dt / L;
        run = slip > 0.25 ? run + 1 : 0;
        expect(run, `slides at ${t.toFixed(2)}`).toBeLessThan(5);
      }
    });

    it("a crawler's planted hand holds its ground", () => {
      const v = info('ZombieCrawl', 'speed');
      const i = sk.index.LeftHand;
      const [a, b] = [at('ZombieCrawl', 0.5).pos[i], at('ZombieCrawl', 1.3).pos[i]];
      expect(Math.abs(b[2] - a[2] + v * 0.8)).toBeLessThan(0.08 * L);
    });

    it('teeth reach the body, where the clips say it is', () => {
      const m = mouth('ZombieFeed', 0);
      expect(Math.abs(m[2] - info('ZombieFeed', 'foodZ'))).toBeLessThan(0.1 * L);
      expect(Math.abs(m[1] - info('ZombieFeed', 'foodY'))).toBeLessThan(0.12 * L);
      // astride: put the victim where `victimZ` says, turned round, and the throat is under the teeth
      const o = mouth('ZombieFeedOver', 0);
      const v = at('CorpseDevoured', 0).pos;
      const throat = [0, 1, 2].map((k) => v[sk.index.Neck][k] * 0.7 + v[sk.index.Head][k] * 0.3);
      expect(Math.abs(info('ZombieFeedOver', 'victimZ') - throat[2] - o[2]), 'along the body').toBeLessThan(0.15 * L);
      expect(o[1] - throat[1], 'above the throat').toBeLessThan(0.28 * L);
      expect(o[1] - throat[1], 'not inside the floor').toBeGreaterThan(-0.05 * L);
    });

    it('the victim ends flat on their back, having fought', () => {
      const T = clip('DeathDevoured').duration;
      const w = at('DeathDevoured', T);
      expect(qRotate(w.rot[sk.index.Chest], [0, 0, 1])[1], 'chest up').toBeGreaterThan(0.9);
      const path = (a: number, b: number) => {
        let s = 0;
        for (let t = a; t < b; t += 0.05) s += dist(at('DeathDevoured', t).pos[sk.index.LeftHand], at('DeathDevoured', t + 0.05).pos[sk.index.LeftHand]);
        return s / (b - a);
      };
      expect(path(1.4, 2.9)).toBeGreaterThan(3 * path(6, 7));
    });
  });
