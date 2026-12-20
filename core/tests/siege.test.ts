import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { clipCategory } from '../src/core/categories';
import { generateCharacter } from '../src/core/character';
import { qRotate, qy } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';

const ZOMBIE = ['ZombieBang', 'ZombieBangLow', 'ZombieAnkleGrab', 'ZombieTurnLeft', 'ZombieTurnRight', 'ZombieTurnAround', 'ZombieDormant', 'ZombieRise', 'ZombieTrip'];
const PLAYER = ['BangDoor', 'HoldDoor', 'AnkleGrabbed', 'TurnStartled', 'ScootBack', 'SprintTrip'];
const ALL = [...ZOMBIE, ...PLAYER];
const POUND = ['ZombieBang', 'ZombieBangLow', 'BangDoor'];
const TURNS = ['ZombieTurnLeft', 'ZombieTurnRight', 'ZombieTurnAround', 'TurnStartled'];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const style of ['realistic', 'chibi', 'blocky', 'pixel'] as StyleId[])
  describe(`the siege: ${style}`, () => {
    const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const arm = sk.dims.upperArmLen + sk.dims.foreArmLen;
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const at = (n: string, t: number) => worldPose(sk, clip(n).sample(t));
    const info = (n: string, k: string) => Number(clip(n).info![k]);
    const main = sk.bones.map((b, i) => [b.name, i] as const).filter(([n]) => n !== 'Root' && !/Index|Middle|Ring|Little|Thumb/.test(n));

    it('every clip exists, in its category', () => {
      for (const n of ZOMBIE) expect(clipCategory(clip(n).name), n).toBe('zombies');
      for (const n of PLAYER) expect(clipCategory(clip(n).name), n).toBe('survival');
    });

    it('nothing pops, loops close without a seam', () => {
      for (const n of ALL) {
        const c = clip(n);
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => at(n, (i / N) * c.duration).pos);
        if (c.loop) for (const [b, j] of main) expect.soft(dist(f[0][j], f[N][j]), `${n} seam ${b}`).toBeLessThan(0.004 * L);
        for (let i = 1; i < N; i++)
          for (const [b, j] of main) {
            // a hand that hits a wall does stop dead, and so does a body that hits the floor
            const spike = POUND.includes(n) && /Hand|LowerArm/.test(b) ? 0.3 * (arm / L) : /Trip/.test(n) ? 0.19 : n === 'AnkleGrabbed' || n === 'ScootBack' ? 0.115 : 0.085;
            const a = [0, 1, 2].map((k) => f[i + 1][j][k] - 2 * f[i][j][k] + f[i - 1][j][k]);
            expect.soft(Math.hypot(...a) / L, `${n} ${b} at ${(i / 60).toFixed(2)}`).toBeLessThan(spike);
          }
      }
    });

    it('nothing goes through the floor', () => {
      for (const n of [...ALL, 'GetUpFromFront'])
        for (let i = 0, N = 120; i <= N; i++) {
          const t = (i / N) * clip(n).duration;
          const w = at(n, t);
          for (const [b, j] of main) if (n !== 'GetUpFromFront' || /Arm|Hand/.test(b)) expect.soft(w.pos[j][1], `${n} ${b} at ${t.toFixed(2)}`).toBeGreaterThan(-0.03 * L);
        }
    });

    it('hands hit the wall and never go through it', () => {
      for (const n of [...POUND, 'HoldDoor']) {
        const wall = info(n, 'wallZ');
        let near = Infinity;
        for (let t = 0; t <= clip(n).duration; t += 1 / 60) {
          const w = at(n, t);
          for (const h of ['LeftHand', 'RightHand']) {
            const gap = wall - w.pos[sk.index[h]][2];
            near = Math.min(near, gap);
            expect.soft(gap, `${n} ${h} at ${t.toFixed(2)}`).toBeGreaterThan(-0.025 * L);
          }
        }
        expect.soft(near, `${n} reaches`).toBeLessThan(0.12 * L + sk.dims.handLen * 0.6);
      }
    });

    it('turns end in the pose they began in, turned; their feet stay put between steps', () => {
      for (const n of TURNS) {
        const c = clip(n);
        const base = n === 'TurnStartled' ? 'Idle' : 'ZombieIdle';
        const q = qy((info(n, 'turnDeg') * Math.PI) / 180);
        const from = at(base, 0).pos;
        const tol = (base === 'Idle' ? 0.08 : 0.02) * L;
        const start = at(n, 0).pos;
        const end = at(n, c.duration).pos;
        for (const [b, j] of main) {
          expect.soft(dist(start[j], from[j]), `${n} start ${b}`).toBeLessThan(tol);
          expect.soft(dist(end[j], qRotate(q, from[j])), `${n} end ${b}`).toBeLessThan(tol);
        }
        let run = 0;
        for (let t = 0; t + 1 / 60 < c.duration; t += 1 / 60) {
          const [a, b] = [at(n, t).pos, at(n, t + 1 / 60).pos];
          const slip = Math.min(...['LeftToes', 'RightToes'].map((f) => dist(a[sk.index[f]], b[sk.index[f]]))) * 60;
          run = slip > 0.1 * L ? run + 1 : 0;
          expect.soft(run, `${n} slides at ${t.toFixed(2)}`).toBeLessThan(n === 'TurnStartled' ? 6 : 4);
        }
      }
    });

    it('clips hand over to each other without a jump', () => {
      for (const [n, from, to] of [['ZombieAnkleGrab', 'ZombieCrawl', 'ZombieCrawl'], ['ZombieRise', 'ZombieDormant', 'ZombieIdle'], ['ZombieTrip', 'ZombieSprint', 'ZombieDormant'], ['SprintTrip', 'Sprint', 'GetUpFromFront'], ['AnkleGrabbed', 'Idle', 'Idle']]) {
        const c = clip(n);
        const tr = c.travel ?? [0, 0, 0];
        const tol = (n.startsWith('Zombie') ? 0.02 : 0.09) * L;
        const [s, a, e, b] = [at(n, 0).pos, at(from, 0).pos, at(n, c.duration).pos, at(to, 0).pos];
        for (const [bn, j] of main) {
          expect.soft(dist(s[j], a[j]), `${from} → ${n} ${bn}`).toBeLessThan(tol);
          expect.soft(dist(e[j], b[j].map((v, k) => v + tr[k])), `${n} → ${to} ${bn}`).toBeLessThan(tol);
        }
      }
    });

    it('the ankle grab: the hand is on the ankle for as long as it holds', () => {
      const z = info('ZombieAnkleGrab', 'victimZ');
      for (let t = info('ZombieAnkleGrab', 'grabTime'); t < info('ZombieAnkleGrab', 'freeTime') - 0.3; t += 0.05) {
        const h = at('ZombieAnkleGrab', t).pos[sk.index.RightHand];
        const f = at('AnkleGrabbed', t).pos[sk.index.RightFoot];
        expect.soft(dist(h, [f[0], f[1], f[2] + z]), `at ${t.toFixed(2)}`).toBeLessThan(0.12 * L + sk.dims.handLen);
      }
    });
  });
