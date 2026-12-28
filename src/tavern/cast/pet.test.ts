import { describe, expect, it } from "vitest";
import { PALETTE } from "../colors";
import { toScreen } from "../layout";
import type { Facing } from "./adventurer";
import { hop, stepAt } from "./limbs";
import { ANIMALS, type Cargo, type PetPose, SPECIES } from "./pet";
import type { View } from "./petparts";
import { pictureOfPet } from "./stage";
import { wayThrough } from "./walker";

// 걷기는 4번째 장을 본다. 발이 모이거나 날개가 같은 자리에 온 장은 서 있는 그림과 같을 수 있다
const POSES: PetPose[] = [
  ...(["stand", "sniff", "inspect", "take"] as const).map((act) => ({ act, step: 2 })),
  ...([undefined, "scroll", "parcel", "planks"] as (Cargo | undefined)[]).map((cargo) => ({ act: "walk" as const, step: 4, cargo })),
];
const FACINGS: Facing[] = ["a+", "b+", "b-", "a-"];

describe("펫의 동물", () => {
  it("모든 동물이 모든 방향과 동작에서 서로 다른 그림으로 나오고, 장면에 있는 색만 쓴다", () => {
    const colors = new Set(PALETTE);
    const seen = new Map<string, string>();
    const wrong: string[] = [];
    for (const species of SPECIES)
      for (const facing of FACINGS)
        // 왼쪽은 오른쪽을 뒤집은 것이라 한 동작만 본다
        for (const pose of facing === "a+" || facing === "b-" ? POSES : POSES.slice(0, 1)) {
          const name = `${species} ${facing} ${pose.act} ${pose.cargo ?? ""}`;
          const { runs } = pictureOfPet({ species, cloak: "blue", facing }, pose);
          const look = runs.map((r) => [r.x, r.y, r.w, r.h, r.color].join()).join(";");
          if (seen.has(look)) wrong.push(`${name} = ${seen.get(look)}`);
          if (runs.some((r) => !colors.has(r.color))) wrong.push(`${name}: 장면에 없는 색`);
          seen.set(look, name);
        }
    expect(wrong).toEqual([]);
  });

  it("디딘 발은 몸이 나아가는 동안 화면의 같은 자리에 남는다", () => {
    const wrong: string[] = [];
    for (const stride of new Set(SPECIES.map((s) => ANIMALS[s].stride)))
      for (const [facing, to] of [["a+", { a: 32, b: 20 }], ["b-", { a: 20, b: 8 }]] as const) {
        const way = wayThrough([{ a: 20, b: 20 }, to]);
        const feet = Array.from({ length: stride }, (_, px) => {
          const { at, step } = way.at(px);
          const body = toScreen(at.a, at.b);
          const v: View = { back: facing === "b-", act: "walk", q: step % stride, walking: true, stride };
          const [walk, leap] = [stepAt(v, 0), hop(v, 5)];
          const spot = ({ x, y }: { x: number; y: number }) => `${Math.round(body.x) + x},${Math.floor(body.y) + y}`;
          return { walk: walk.down && spot(walk), leap: !leap.air && spot(leap) };
        });
        for (const gait of ["walk", "leap"] as const) {
          const spots = new Set(feet.map((f) => f[gait]).filter(Boolean));
          if (spots.size !== 1) wrong.push(`${stride} ${facing} ${gait}: ${[...spots].join(" ")}`);
        }
      }
    expect(wrong).toEqual([]);
  });
});
