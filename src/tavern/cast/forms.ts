// 몸의 꼴 일곱 — 살피고(sniff) 보고(inspect) 받는(take) 자세와 짐을 두는 법을 꼴마다 한 번만 정한다.
// 동물은 머리, 목도리, 팔을 따로 놓기만 하면 자세를 얻는다. 어울리지 않는 자리는 동물이 덮어쓴다.
import type { Dots, Point } from "./dots";
import { type Animal, type Cargo, gripAt, type Hold, type Move, type Pen, type View } from "./petparts";

type Put = (d: Dots, dx?: number, dy?: number) => void;
/** put: 몸과 꼬리. foot: 바닥을 디딘 다리. 몸이 기울어도 제자리에 남는다. head: 머리에 붙은 것(귀, 뿔, 부리까지). neck: 목도리. arms: 손이 바쁘면 사라지는 팔. lean: 머리가 몸보다 나아가고 내려간 px(긴 목의 끝을 머리에 잇는 데 쓴다). */
export type Limbs = Pen & { head: Put; neck: Put; arms: Put; lean: Lean };
type Art = (pen: Limbs, v: View) => void;

/** 짐의 아래 가운데가 놓이는 자리. 그림을 찍는 좌표로 적으면 몸이 움직일 때 짐이 따라간다. */
type Spots = {
  /** 꾸러미와 널빤지를 이는 머리 위. */
  top: Point;
  /** 적으면 꾸러미와 널빤지를 머리에 이는 대신 등에 싣는다. */
  saddle?: Point;
  /** 두루마리를 무는 입. */
  mouth: Point;
  /** 손이 있는 동물이 두루마리와 꾸러미를 안는 배 앞. */
  hug: Point;
};
type Lean = { nod: number; ahead: number };
/** 짐을 드는 두 팔: 왼팔과 오른팔의 색, 두 어깨의 왼쪽 끝과 윗줄. */
type Arms = { far: string; near: string; at?: [left: number, right: number, y: number] };
type Spec = Pick<Animal, "name" | "stride" | "tall" | "leap"> & {
  front: Art;
  back: Art;
  spots?: Partial<Spots> | ((v: View) => Partial<Spots>);
  /** 발자국을 살필 때 머리가 내려가고 나아가는 px. */
  sniff?: Lean;
  /** 목도리가 긴 목의 밑동이나 몸통에 있다. 머리를 숙여도 가려지지 않으므로 따라가지 않는다. */
  chest?: boolean;
};
/** whole: 머리만이 아니라 몸 전체가 기운다. afloat: 떠 있어서 다리와 그림자까지 함께 간다. hugs: 두 손으로 짐을 안는 때. */
type Form = { sniff: Lean; x: number; mouth: Point; whole?: boolean; afloat?: boolean; hugs?: (v: View) => boolean };

/** 짐마다 왼쪽 위에서 아래 가운데까지의 px. */
const REST: Record<Cargo, Point> = { scroll: [6, 5], parcel: [6, 9], planks: [12, 7] };
const rest = (cargo: Cargo, [x, y]: Point, on: Hold["on"], behind?: Hold["behind"]): Hold => ({ x: x - REST[cargo][0], y: y - REST[cargo][1], on, behind });

/** 앉아 있던 자리에서 비켜선 px과, 머리가 내려가고 나아간 px. */
function leanOf({ act, q, back }: View, sniff: Lean, aside: number) {
  // 뒷모습은 화면 안쪽을 살피므로 덜 내려간다
  if (act === "sniff") return { aside: 0, ahead: sniff.ahead, nod: (back ? Math.min(sniff.nod, 3) : sniff.nod) + (q % 2) * 2 };
  if (act === "inspect") return { aside, ahead: [0, 1, 2, 1][q % 4], nod: 2 };
  return { aside: 0, ahead: 0, nod: act === "take" ? -1 : 0 };
}

function shape(form: Form, { name, stride, tall, leap, front, back, spots, sniff = form.sniff, chest }: Spec, arms?: Arms): Animal {
  const spotsOf = (v: View): Spots => ({ top: [form.x, 1 - tall], mouth: form.mouth, hug: [1, 0], ...(typeof spots === "function" ? spots(v) : spots) });
  const hugs = form.hugs ?? (() => false);
  const busy = (v: View) => hugs(v) && (!!v.cargo || v.act === "take" || v.act === "inspect");
  // 돋보기를 손으로 쥐면 팔이 닿을 만큼 다가앉는다
  const near = arms ? -2 : -7;
  return {
    name,
    stride,
    tall,
    leap,
    aside: near,
    drift: form.afloat ? sniff.ahead : 0,
    beside: true,
    hold(v) {
      const { top, saddle, mouth, hug } = spotsOf(v);
      const far = v.back ? "body" : undefined;
      const above = (cargo: Cargo) => (saddle ? rest(cargo, saddle, "neck", v.back ? undefined : "head") : rest(cargo, top, "head"));
      // 뒷모습에서는 입과 배가 화면 안쪽을 향한다
      const within = ([x, y]: Point): Point => (v.back ? [x + 11, y - 3] : [x, y]);
      return hugs(v)
        ? { scroll: rest("scroll", within(hug), "neck", far), parcel: rest("parcel", within(hug), "neck", far), planks: above("planks") }
        : { scroll: rest("scroll", within(mouth), "head", far), parcel: above("parcel"), planks: above("planks") };
    },
    body({ layer, put }, v) {
      const { aside, ahead, nod } = leanOf(v, sniff, near);
      const move = (x: number, y: number, part?: "head" | "neck"): Put => (d, dx = 0, dy = 0) => put(d, dx + aside + x, dy + y, part);
      const trunk = form.whole ? move(ahead, nod) : move(0, 0);
      // 두루마리를 받을 때는 온몸이 1px 솟는다
      const foot = form.afloat || v.act === "take" ? trunk : move(0, 0);
      // 발자국을 살피느라 숙인 머리가 목도리를 덮지 않게, 목도리도 머리만큼 내려간다
      const tied = form.whole || (v.act === "sniff" && !v.back && !chest);
      const neck = tied ? move(ahead, nod, "neck") : move(ahead >> 1, Math.min(nod, 2), "neck");
      (v.back ? back : front)({ layer, put: trunk, foot, head: move(ahead, nod, "head"), neck, arms: busy(v) ? () => {} : trunk, lean: { nod, ahead } }, v);
    },
    hands: arms && ((pen, v, neck) => { if (busy(v)) reach(pen, v, arms, spotsOf(v), neck); }),
  };
}

/** 바쁜 두 팔: 돋보기를 쥐거나, 두루마리를 받으러 들거나, 짐을 안거나 받친다. */
function reach({ layer, put }: Pen, v: View, { far, near, at: [left, right, y] = [-7, 6, -11] }: Arms, { top, hug: [x, floor] }: Spots, { dx, dy }: Move) {
  const arm = (ch: string, ...points: Point[]) => {
    const d = layer();
    // 막대는 옆으로만 굵어서, 옆으로 뻗은 팔은 한 줄을 겹쳐야 가늘어지지 않는다
    points.slice(1).forEach(([bx, by], i) => { for (const row of [0, 1]) d.line(points[i][0], points[i][1] + row, bx, by + row, ch, 3); });
    put(d, dx, dy);
  };
  const caught = v.act === "take" && v.q % 4 === 3;
  if (v.act === "inspect") {
    const grip = gripAt(v);
    arm(near, [right, y], [grip.x - 2 - dx, grip.y - 1 - dy]);
    arm(far, [left, y], [left - 1, y + 6]);
  } else if (v.cargo === "planks" || (v.act === "take" && !caught)) {
    const high = v.cargo === "planks" ? top[1] : y - 7;
    arm(far, [left, y], [left - 5, y - 3], [left - 5, high]);
    arm(near, [right, y], [right + 5, y - 3], [right + 5, high]);
  } else if (v.back) arm(near, [right, y], [right + 3, y + 5]);
  else {
    arm(far, [left, y], [x - 8, floor - 5]);
    arm(near, [right, y], [x + 6, floor - 5]);
  }
}

const formOf = (form: Form) => (spec: Spec) => shape(form, spec);
const handyOf = (form: Form) => (spec: Spec & { arms: Arms }) => shape(form, spec, spec.arms);

/** 네발 — 머리에 이고 입에 문다. */
export const four = formOf({ sniff: { nod: 7, ahead: 4 }, x: 4, mouth: [4, -4] });
/** 새 — 머리에 이고 부리에 문다. 나는 새와 걷는 새가 같다. */
export const bird = formOf({ sniff: { nod: 6, ahead: 4 }, x: 1, mouth: [6, -9] });
/** 바닥에 붙은 것(벌레, 거북이, 고슴도치) — 머리가 이미 낮아서 조금만 숙인다. */
export const low = formOf({ sniff: { nod: 2, ahead: 3 }, x: 0, mouth: [8, 1] });
/** 떠 있는 것 — 몸이 통째로 기운다. */
export const afloat = formOf({ sniff: { nod: 3, ahead: 4 }, x: 1, mouth: [6, -1], whole: true, afloat: true });
/** 머리와 몸이 한 덩어리로 바닥을 디딘 것 — 발은 남고 몸만 조금 기운다. */
export const stout = formOf({ sniff: { nod: 1, ahead: 3 }, x: 1, mouth: [6, -1], whole: true });
/** 두 발로 선 것 — 두 손으로 안고, 널빤지는 이고 받친다. */
export const upright = handyOf({ sniff: { nod: 5, ahead: 5 }, x: 1, mouth: [1, -4], hugs: () => true });
/** 서면 두 발, 가면 네발 — 서 있을 때만 손을 쓴다. */
export const sitter = handyOf({ sniff: { nod: 6, ahead: 4 }, x: 1, mouth: [4, -4], hugs: (v) => !v.walking });
