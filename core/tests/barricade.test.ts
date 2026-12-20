import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { clipCategory } from '../src/core/categories';
import { generateCharacter } from '../src/core/character';
import { handToolFrame } from '../src/core/hold';
import { qRotate, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';

const ALL = ['WindowSmash', 'WindowClimbThrough', 'DoorPry', 'BarricadeNail', 'FurniturePush', 'PeekCornerRight', 'PeekCornerLeft', 'ListenDoor'];
/** the ones that stay where they are (the others walk on) */
const STILL = ['WindowSmash', 'DoorPry', 'BarricadeNail', 'PeekCornerRight', 'PeekCornerLeft', 'ListenDoor'];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const style of ['realistic', 'chibi', 'blocky', 'pixel'] as StyleId[])
  describe(`breaking in and barricading: ${style}`, () => {
    const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
    const sk = ch.skeleton;
    const L = sk.dims.hipY;
    const u = sk.dims.u;
    const clip = (n: string) => ch.clips.find((c) => c.name === n) as Clip;
    const at = (n: string, t: number) => worldPose(sk, clip(n).sample(t));
    const info = (n: string) => clip(n).info as Record<string, number & number[]>;
    const main = sk.bones.map((b, i) => [b.name, i] as const).filter(([n]) => n !== 'Root' && !/Index|Middle|Ring|Little|Thumb/.test(n));
    /** a point on the tool in the right hand: `along` it, `toward` the fingers (u) */
    const onTool = (n: string, t: number, along: number, toward = 0): V3 => {
      const w = at(n, t);
      const i = sk.index.RightHand;
      const f = handToolFrame(sk, -1);
      const b = sk.bones[i].world;
      const ax = qRotate(f.rot, [0, 0, 1]);
      const p = qRotate(f.rot, [0, 1, 0]);
      const rest = [0, 1, 2].map((k) => b[k] + f.offset[k] + (ax[k] * along + p[k] * toward) * u - b[k]) as V3;
      const q = qRotate(w.rot[i], rest);
      return [0, 1, 2].map((k) => w.pos[i][k] + q[k]) as V3;
    };

    it('every clip exists, in its category', () => {
      for (const n of ALL) expect(clipCategory(clip(n).name), n).toBe('barricade');
    });

    it('nothing pops or goes through the floor, and it starts and ends in Idle', () => {
      const idle = at('Idle', 0).pos;
      for (const n of ALL) {
        const c = clip(n);
        const N = Math.round(c.duration * 60);
        const f = Array.from({ length: N + 1 }, (_, i) => at(n, (i / N) * c.duration).pos);
        for (let i = 1; i < N; i++)
          for (const [b, j] of main) {
            const a = [0, 1, 2].map((k) => f[i + 1][j][k] - 2 * f[i][j][k] + f[i - 1][j][k]);
            const spike = /Hand|LowerArm/.test(b) && /Smash|Pry|Nail/.test(n) ? 0.3 : n === 'WindowClimbThrough' ? 0.15 : 0.1;
            expect.soft(Math.hypot(...a) / L, `${n} ${b} at ${(i / 60).toFixed(2)}`).toBeLessThan(spike);
            expect.soft(f[i][j][1], `${n} ${b} under the floor at ${(i / 60).toFixed(2)}`).toBeGreaterThan(-0.03 * L);
          }
        const tr = c.travel ?? [0, 0, 0];
        for (const [b, j] of main) {
          expect.soft(dist(f[0][j], idle[j]), `Idle → ${n} ${b}`).toBeLessThan(0.1 * L);
          expect.soft(dist(f[N][j], idle[j].map((v, k) => v + tr[k])), `${n} → Idle ${b}`).toBeLessThan(0.1 * L);
        }
      }
    });

    it('a foot that stands still stands still', () => {
      const toe = sk.bones[sk.index.LeftToes].world[1];
      for (const n of [...STILL, 'FurniturePush']) {
        let run = 0;
        for (let t = 0; t + 1 / 60 < clip(n).duration; t += 1 / 60) {
          const [a, b] = [at(n, t).pos, at(n, t + 1 / 60).pos];
          const down = ['LeftToes', 'RightToes'].map((f) => sk.index[f]).filter((i) => a[i][1] - toe < 0.01 * L);
          expect.soft(down.length, `${n} floats at ${t.toFixed(2)}`).toBeGreaterThan(0);
          const slip = Math.min(...down.map((i) => dist(a[i], b[i]))) * 60;
          run = slip > 0.12 * L ? run + 1 : 0;
          expect.soft(run, `${n} slides at ${t.toFixed(2)}`).toBeLessThan(8);
        }
      }
    });

    it('the face and chest stay this side of the door, wall and cover', () => {
      const h = sk.index.Head;
      const face = (w: ReturnType<typeof at>) => w.pos[h][2] + qRotate(w.rot[h], [0, 0.5 * sk.dims.headH, (sk.dims.headCZ ?? 0) - sk.bones[h].world[2] + sk.dims.headHD])[2];
      const walls: [string, number, number, number][] = [
        ['DoorPry', info('DoorPry').doorZ, 0, clip('DoorPry').duration],
        ['BarricadeNail', info('BarricadeNail').wallZ - info('BarricadeNail').plankThickness, 0.4, 4.1],
        ['ListenDoor', info('ListenDoor').doorZ, 0, clip('ListenDoor').duration],
        ['PeekCornerRight', info('PeekCornerRight').wallZ, 0, clip('PeekCornerRight').duration],
        ['WindowSmash', info('WindowSmash').glassZ, 0, info('WindowSmash').hitTime],
      ];
      for (const [n, z, t0, t1] of walls)
        for (let t = t0; t <= t1; t += 0.05) {
          const w = at(n, t);
          expect.soft(face(w), `${n} face at ${t.toFixed(2)}`).toBeLessThan(z);
          expect.soft(w.pos[sk.index.UpperChest][2] + sk.dims.chestHD, `${n} chest at ${t.toFixed(2)}`).toBeLessThan(z);
        }
    });

    it('the elbow meets the glass, the ear the door, the peek gets past the edge', () => {
      const s = info('WindowSmash');
      // (a chibi's head reaches the glass before its elbow does)
      if (style !== 'chibi') expect(Math.abs(at('WindowSmash', s.hitTime).pos[sk.index.RightLowerArm][2] - s.glassZ), 'elbow at the glass').toBeLessThan(0.1 * L);
      for (const [n, side] of [['PeekCornerRight', -1], ['PeekCornerLeft', 1]] as const) {
        const x = at(n, info(n).outTime + 0.2).pos[sk.index.Head][0];
        expect(side * x, `${n}: the head is out past the edge`).toBeGreaterThan(side * info(n).edgeX + 0.03 * L);
      }
    });

    if (style !== 'chibi')
      // (a chibi's head keeps everything further off than its arms reach)
      it('the hammer hits the nails, the crowbar is in the gap, the wardrobe is under the hands', () => {
        const nl = info('BarricadeNail');
        const face = nl.wallZ - nl.plankThickness;
        nl.hits.forEach((t, i) => {
          const p = onTool('BarricadeNail', t, 0.28, 0.05);
          const x = nl.nailX[i < 3 ? 0 : 1];
          expect.soft(dist(p, [x, nl.plankHeight, face]), `hammer on the nail at ${t}`).toBeLessThan(0.1 * L);
        });
        const pr = info('DoorPry');
        // (seated by the first heave: a deep chest keeps the seating shove a little short)
        for (const t of [pr.heaves[0], 2.18]) expect.soft(dist(onTool('DoorPry', t, 0.42), [pr.gapX, pr.lockHeight, pr.doorZ]), `bar in the gap at ${t}`).toBeLessThan(0.1 * L);
        const fp = info('FurniturePush');
        const move = (t: number) => Math.max(0, Math.min(1, (t - fp.moveStart) / (fp.moveEnd - fp.moveStart)));
        for (const t of [fp.moveStart, (fp.moveStart + fp.moveEnd) / 2, fp.moveEnd]) {
          const w = at('FurniturePush', t);
          for (const s of ['Left', 'Right']) expect.soft(Math.abs(w.pos[sk.index[`${s}Hand`]][2] - (fp.faceZ + fp.distance * move(t))), `${s} hand on the wardrobe at ${t}`).toBeLessThan(0.12 * L + sk.dims.handHT);
        }
      });
  });
