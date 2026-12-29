// 펫이 될 수 있는 동물 백 마리와, 그 그림을 찍는 문. 목도리는 주인의 망토 색이다.
// 동물의 그림은 animals/에 묶음마다, 몸의 꼴이 같은 것끼리의 자세는 forms.ts에, 짐과 도구는 petparts.ts에 있다.
import { CLOAKS, type Cloak } from "../colors";
import { type Facing, isBack, isLeft } from "./adventurer";
import { BIRDS } from "./animals/birds";
import { BUGS } from "./animals/bugs";
import { dragon } from "./animals/dragon";
import { FARM } from "./animals/farm";
import { FOREST } from "./animals/forest";
import { FOWL } from "./animals/fowl";
import { fox } from "./animals/fox";
import { MYTH } from "./animals/myth";
import { penguin } from "./animals/penguin";
import { REPTILES } from "./animals/reptiles";
import { SAVANNA } from "./animals/savanna";
import { SEA } from "./animals/sea";
import { WILD } from "./animals/wild";
import { Dots, type Paint, type Picture } from "./dots";
import { type Animal, drawAnimal, type PetPose } from "./petparts";

export type { Cargo, PetPose } from "./petparts";

const TABLE = { fox, penguin, dragon, ...FOREST, ...FARM, ...SAVANNA, ...WILD, ...BIRDS, ...FOWL, ...SEA, ...REPTILES, ...BUGS, ...MYTH };
/** 저장하는 값이라 바꾸지 않는다. */
export type Species = keyof typeof TABLE;
export const ANIMALS: Record<Species, Animal> = TABLE;
export const SPECIES = Object.keys(TABLE) as Species[];
export const PET_NAMES = Object.fromEntries(SPECIES.map((s) => [s, TABLE[s].name])) as Record<Species, string>;
/** 고르는 창에 보이는 묶음과 차례. */
export const PET_GROUPS: { name: string; species: Species[] }[] = [
  {
    name: "숲과 농장",
    species: [
      "fox", "raccoon", "cat", "dog", "rabbit", "squirrel", "hedgehog", "wolf", "shiba", "poodle", "bear",
      "panda", "redPanda", "deer", "boar", "piglet", "sheep", "goat", "cow", "pony", "donkey", "alpaca",
      "weasel", "otter", "beaver", "skunk", "badger", "hamster", "mouse",
    ],
  },
  {
    name: "초원과 열대, 추운 곳",
    species: [
      "lion", "tiger", "leopard", "elephant", "giraffe", "zebra", "hippo", "rhino", "monkey", "gorilla", "sloth",
      "koala", "kangaroo", "capybara", "armadillo", "anteater", "camel", "meerkat", "fennec", "polarBear", "wombat", "platypus",
    ],
  },
  {
    name: "새와 바다",
    species: [
      "owl", "penguin", "duck", "chick", "rooster", "sparrow", "crow", "parrot", "eagle", "peacock", "flamingo",
      "swan", "toucan", "ostrich", "hummingbird", "puffin", "gull", "pigeon", "turkey", "seal", "walrus", "crab",
      "octopus", "jellyfish", "whale",
    ],
  },
  {
    name: "파충류와 벌레, 상상의 동물",
    species: [
      "frog", "turtle", "lizard", "chameleon", "crocodile", "snake", "axolotl", "snail", "bee", "ladybug", "butterfly",
      "spider", "bat", "mole", "scorpion", "mantis", "beetle", "dragonfly", "unicorn", "griffin", "phoenix", "dino",
      "cerberus", "dragon",
    ],
  },
];

export function drawPet(species: Species, cloak: Cloak, facing: Facing, pose: PetPose): Picture {
  const c = CLOAKS[cloak];
  const own: Record<string, Paint> = { "1": [c, 0], "2": [c, 1], "3": [c, 2], "4": [c, 3] };
  const sheet = new Dots(own);
  const flip = isLeft(facing);
  const pen = { layer: () => new Dots(own), put: (d: Dots, dx = 0, dy = 0) => void d.over(sheet, { flip, dx, dy }) };
  const animal = ANIMALS[species];
  drawAnimal(animal, pen, { back: isBack(facing), act: pose.act, q: pose.step, walking: pose.act === "walk", cargo: pose.cargo, stride: animal.stride });
  return sheet.picture();
}
