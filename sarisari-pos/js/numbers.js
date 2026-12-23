// Numbers written out as words, so a voice says them the way people do. Up to 999,999,999.

const ONES = ["", "isa", "dalawa", "tatlo", "apat", "lima", "anim", "pito", "walo", "siyam"];
const TEENS = ["sampu", "labing-isa", "labindalawa", "labintatlo", "labing-apat", "labinlima", "labing-anim", "labimpito", "labingwalo", "labinsiyam"];
const TENS = ["", "", "dalawampu", "tatlumpu", "apatnapu", "limampu", "animnapu", "pitumpu", "walumpu", "siyamnapu"];

/** The form a number takes before the thing it counts: "lima" → "limang", "apat" → "apat na". */
export const linked = (words) => (/[aeiou]$/.test(words) ? `${words}ng` : words.endsWith("n") ? `${words}g` : `${words} na`);

export function tagalog(n) {
  if (n >= 1_000_000) return group(n, 1_000_000, "milyon");
  if (n >= 1000) return group(n, 1000, "libo");
  if (n >= 100) {
    const count = linked(ONES[Math.floor(n / 100)]);
    // "daan" turns into "raan" after "na".
    return withRest(`${count} ${count.endsWith(" na") ? "raan" : "daan"}`, n % 100);
  }
  if (n >= 20) return TENS[Math.floor(n / 10)] + (n % 10 ? `'t ${ONES[n % 10]}` : "");
  return n >= 10 ? TEENS[n - 10] : ONES[n];
}

const withRest = (head, rest) => (rest === 0 ? head : `${head}${rest < 100 ? " at" : ""} ${tagalog(rest)}`);
const group = (n, size, name) => withRest(`${linked(tagalog(Math.floor(n / size)))} ${name}`, n % size);

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const BIG = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function english(n) {
  for (const [size, name] of [[1_000_000, "million"], [1000, "thousand"], [100, "hundred"]]) {
    if (n >= size) return `${english(Math.floor(n / size))} ${name}${n % size ? ` ${english(n % size)}` : ""}`;
  }
  if (n >= 20) return BIG[Math.floor(n / 10)] + (n % 10 ? `-${SMALL[n % 10]}` : "");
  return SMALL[n];
}
