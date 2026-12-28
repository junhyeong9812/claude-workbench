// 펫 — 여우, 펭귄, 아기 용. 목도리는 주인의 망토 색이다. 동물마다 파일 하나, 함께 쓰는 것은 petparts.ts에 있다.
import { CLOAKS, type Cloak } from "../colors";
import { type Facing, isBack, isLeft } from "./adventurer";
import { Dots, type Paint, type Picture } from "./dots";
import { dragon } from "./dragon";
import { fox } from "./fox";
import { penguin } from "./penguin";
import { type Animal, drawAnimal, type PetPose } from "./petparts";

export { type Cargo, PET_STRIDE, type PetPose } from "./petparts";
const ANIMALS = { fox, penguin, dragon } satisfies Record<string, Animal>;
export type Species = keyof typeof ANIMALS;
export const SPECIES = Object.keys(ANIMALS) as Species[];
/** 고르는 창에 보이는 이름. */
export const PET_NAMES: Record<Species, string> = { fox: "여우", penguin: "펭귄", dragon: "아기 용" };
/** 고르는 창에 보이는 묶음과 차례. */
export const PET_GROUPS: { name: string; species: Species[] }[] = [
  { name: "숲과 농장", species: ["fox"] },
  { name: "새와 바다", species: ["penguin"] },
  { name: "파충류와 벌레, 상상의 동물", species: ["dragon"] },
];
export const PET_TALL = Object.fromEntries(SPECIES.map((s) => [s, ANIMALS[s].tall])) as Record<Species, number>;

export function drawPet(species: Species, cloak: Cloak, facing: Facing, pose: PetPose): Picture {
  const c = CLOAKS[cloak];
  const own: Record<string, Paint> = { "1": [c, 0], "2": [c, 1], "3": [c, 2], "4": [c, 3] };
  const sheet = new Dots(own);
  const flip = isLeft(facing);
  const pen = { layer: () => new Dots(own), put: (d: Dots, dx = 0, dy = 0) => d.over(sheet, { flip, dx, dy }) };
  drawAnimal(ANIMALS[species], pen, { back: isBack(facing), act: pose.act, q: pose.step, walking: pose.act === "walk", cargo: pose.cargo });
  return sheet.picture();
}
