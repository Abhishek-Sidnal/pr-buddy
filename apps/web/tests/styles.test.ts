import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT_MS } from "../src/use-presence.js";

/**
 * Holds the style sheets to docs/DESIGN-SYSTEM.md: every raw value is a token, every pair of
 * colours in use is readable, and what a person asked their device for is respected.
 */

interface Declaration {
  /** The at-rules and the selector around it, outermost first. */
  readonly context: readonly string[];
  readonly property: string;
  readonly value: string;
}

function withoutComments(css: string): string {
  return css
    .split("/*")
    .map((part, index) => (index === 0 ? part : part.slice(part.indexOf("*/") + 2)))
    .join("");
}

/** Reads a style sheet of the kind this project writes: no braces or semicolons in strings. */
function parse(css: string): Declaration[] {
  const declarations: Declaration[] = [];
  const context: string[] = [];
  let text = "";
  const finish = (): void => {
    const colon = text.indexOf(":");
    if (colon > 0) {
      declarations.push({
        context: [...context],
        property: text.slice(0, colon).trim(),
        value: text
          .slice(colon + 1)
          .split(/\s/)
          .filter((word) => word !== "")
          .join(" "),
      });
    }
    text = "";
  };
  for (const character of withoutComments(css)) {
    if (character === "{") {
      context.push(text.trim());
      text = "";
    } else if (character === "}") {
      finish();
      context.pop();
    } else if (character === ";") {
      finish();
    } else {
      text += character;
    }
  }
  return declarations;
}

/** The words of a value without `var(--name)`, whose names are free to contain anything. */
function literalsOf(value: string): string[] {
  return value
    .split("var(")
    .map((part, index) => (index === 0 ? part : part.slice(part.indexOf(")") + 1)))
    .join(" ")
    .split(/[\s,()/*]/)
    .filter((word) => word !== "");
}

/** Read from the disk: imported, a style sheet is empty in a test. */
const read = (name: string): Declaration[] =>
  parse(readFileSync(join(import.meta.dirname, "../src/styles", name), "utf8"));
const app = read("app.css");
const tokens = read("tokens.css");

const show = ({ context, property, value }: Declaration): string =>
  `${context.join(" ")} { ${property}: ${value} }`;

/** The declarations that break a rule, written out so that a failure names them. */
function offenders(
  applies: (property: string) => boolean,
  isWrong: (word: string) => boolean,
): string[] {
  return app
    .filter(({ property, value }) => applies(property) && literalsOf(value).some(isWrong))
    .map(show);
}

/** With the names of the spaces, which stand for `color()`: `color` alone is also a property. */
const COLOUR_FUNCTIONS =
  "rgb rgba hsl hsla hwb lab lch oklab oklch color-mix srgb srgb-linear display-p3".split(" ");
const NAMED_COLOURS =
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue
  darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
  darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise
  darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen
  fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred
  indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta
  maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
  navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen
  paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
  rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue
  slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`.split(/\s+/);

const COLOURS = new Set([...COLOUR_FUNCTIONS, ...NAMED_COLOURS]);
const EASINGS = new Set(
  "ease ease-in ease-out ease-in-out linear steps step-start step-end cubic-bezier".split(" "),
);
const SPACING = ["margin", "padding", "gap", "row-gap", "column-gap", "inset", "font-size"];

const startsWithDigit = (word: string): boolean => /^[-+]?\.?\d/.test(word);
const isDuration = (word: string): boolean => startsWithDigit(word) && word.endsWith("s");
/** A number with a unit, other than a hairline or a percentage. Zero and factors have no unit. */
const isLength = (word: string): boolean =>
  startsWithDigit(word) && /[a-z]$/i.test(word) && word !== "1px" && word !== "-1px";
const isMotion = (property: string): boolean =>
  property.startsWith("transition") || property.startsWith("animation");

describe("the style sheet uses tokens", () => {
  it("is read by this test", () => {
    expect(app.length).toBeGreaterThan(400);
    expect(tokens.length).toBeGreaterThan(80);
  });

  it("has no colour of its own", () => {
    expect(
      offenders(
        () => true,
        (word) => word.startsWith("#") || COLOURS.has(word.toLowerCase()),
      ),
    ).toEqual([]);
  });

  it("has no duration or easing of its own", () => {
    expect(offenders(isMotion, (word) => isDuration(word) || EASINGS.has(word))).toEqual([]);
  });

  it("has no layer of its own", () => {
    expect(offenders((property) => property === "z-index", startsWithDigit)).toEqual([]);
  });

  it("has no type size or space of its own", () => {
    expect(
      offenders(
        (property) =>
          SPACING.some((name) => property === name || property.startsWith(`${name}-`)) ||
          property === "border-radius",
        isLength,
      ),
    ).toEqual([]);
  });

  it("has no line height, letter spacing or weight of its own", () => {
    expect(
      offenders(
        (property) => ["line-height", "letter-spacing", "font-weight"].includes(property),
        startsWithDigit,
      ),
    ).toEqual([]);
  });

  it("uses only tokens that exist", () => {
    const defined = new Set(
      [...tokens, ...app].map(({ property }) => property).filter((name) => name.startsWith("--")),
    );
    const used = [...tokens, ...app].flatMap(({ value }) =>
      value
        .split("var(")
        .slice(1)
        .map((part) => part.slice(0, part.indexOf(")"))),
    );
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });

  it("changes its layout only at the documented widths", () => {
    const widths = new Set(
      app
        .flatMap(({ context }) => context)
        .filter((rule) => rule.startsWith("@") && rule.includes("-width:")),
    );
    expect([...widths].sort()).toEqual([
      "@container page (min-width: 44rem)",
      "@container page (min-width: 56rem)",
      "@container table (max-width: 43.9375rem)",
      "@container table (min-width: 56rem)",
      "@media (max-width: 63.9375rem)",
      "@media (min-width: 64rem)",
    ]);
  });

  it("moves nothing but transforms, opacity, colours and the height of an opening finding", () => {
    const allowed = new Set([
      "none",
      "color",
      "background-color",
      "border-color",
      "text-decoration-color",
      "opacity",
      "transform",
      "display",
      "overlay",
      "grid-template-rows",
    ]);
    const moved = app
      .filter(({ property }) => property === "transition")
      .flatMap(({ value }) => value.split(", ").map((part) => part.split(" ")[0] ?? ""));
    expect(moved.length).toBeGreaterThan(20);
    expect(moved.filter((name) => !allowed.has(name))).toEqual([]);
  });
});

describe("what a person asked their device for", () => {
  const inMedia = (sheet: readonly Declaration[], query: string): Record<string, string> =>
    Object.fromEntries(
      sheet
        .filter(({ context }) => context[0] === `@media (${query})`)
        .map(({ property, value }) => [property, value]),
    );

  it("stops movement and the shimmer for reduced motion", () => {
    expect(inMedia(tokens, "prefers-reduced-motion: reduce")).toEqual({
      "--duration-fast": "0ms",
      "--duration-base": "0ms",
      "--duration-panel": "0ms",
      "--press-scale": "1",
    });
    expect(inMedia(app, "prefers-reduced-motion: reduce")).toEqual({
      display: "none",
      animation: "none",
    });
  });

  it("is solid for reduced transparency, and blurs nothing for anyone", () => {
    expect(inMedia(tokens, "prefers-reduced-transparency: reduce")).toEqual({
      "--color-backdrop": "var(--color-bg)",
    });
    expect(app.filter(({ property }) => property.includes("filter"))).toEqual([]);
  });

  it("draws stronger lines, and a line around every pill, for more contrast", () => {
    expect(inMedia(tokens, "prefers-contrast: more")).toMatchObject({
      "--color-border": "var(--color-border-control)",
      "--color-pill-border": "currentcolor",
    });
  });

  it("makes targets at least 44px tall for a finger", () => {
    expect(inMedia(tokens, "pointer: coarse")).toMatchObject({ "--control-height": "2.75rem" });
  });

  it("keeps what closes drawn for exactly as long as it takes to leave", () => {
    expect(tokens.find(({ property }) => property === "--duration-panel")?.value).toBe(
      `${EXIT_MS}ms`,
    );
  });
});

type Rgb = readonly [number, number, number];

const isRoot = ({ context }: Declaration): boolean => context.join() === ":root";
const isChosenDark = ({ context }: Declaration): boolean =>
  context.join() === ':root[data-theme="dark"]';
const isSystemDark = ({ context }: Declaration): boolean =>
  context[0] === "@media (prefers-color-scheme: dark)";

const table = (declarations: readonly Declaration[]): Map<string, string> =>
  new Map(declarations.map(({ property, value }) => [property, value]));

const LIGHT = table(tokens.filter(isRoot));
const DARK = new Map([...LIGHT, ...table(tokens.filter(isChosenDark))]);

/** The colour a token stands for: a hex value, or a mix of two other tokens. */
function resolve(theme: ReadonlyMap<string, string>, name: string): Rgb {
  const value = theme.get(name) ?? "";
  if (value.startsWith("#")) {
    const channel = (start: number): number => Number.parseInt(value.slice(start, start + 2), 16);
    return [channel(1), channel(3), channel(5)];
  }
  const [, first = "", second = ""] = value.split("var(").map((part) => part.split(")")[0] ?? "");
  const share = Number.parseInt(value.split(") ")[1] ?? "", 10) / 100;
  const from = resolve(theme, first);
  const to = resolve(theme, second);
  const mix = (index: 0 | 1 | 2): number => from[index] * share + to[index] * (1 - share);
  return [mix(0), mix(1), mix(2)];
}

/** Relative luminance and contrast as WCAG 2.2 defines them. */
function luminance(colour: Rgb): number {
  const linear = (channel: number): number => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(colour[0]) + 0.7152 * linear(colour[1]) + 0.0722 * linear(colour[2]);
}

function contrast(theme: ReadonlyMap<string, string>, one: string, other: string): number {
  const [darker = 0, lighter = 0] = [one, other]
    .map((name) => luminance(resolve(theme, `--color-${name}`)))
    .sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

const SURFACES = ["bg", "surface", "surface-raised"];
const TINTS = ["neutral", "accent", "success", "warning", "high", "danger", "info"];

/** Every pair the style sheet draws: what is in front, what is behind, and the least contrast. */
const PAIRS: readonly (readonly [string, string, number])[] = [
  ...SURFACES.map((surface) => ["text", surface, 4.5] as const),
  ...TINTS.map((tint) => ["text", `${tint}-soft`, 4.5] as const),
  ...SURFACES.map((surface) => ["text-secondary", surface, 4.5] as const),
  ["on-accent", "accent", 4.5],
  ["on-accent", "accent-hover", 4.5],
  ["success", "bg", 4.5],
  ...SURFACES.map((surface) => ["border-control", surface, 3] as const),
  ...SURFACES.map((surface) => ["focus", surface, 3] as const),
  ...SURFACES.map((surface) => ["accent", surface, 3] as const),
  ["text-secondary", "neutral-soft", 3],
  ["success", "success-soft", 3],
  ["warning", "warning-soft", 3],
  ["severity-high", "high-soft", 3],
  ["danger", "danger-soft", 3],
  ["info", "info-soft", 3],
];

describe("the colours", () => {
  it("are the same for a dark device and for a chosen dark theme", () => {
    expect(table(tokens.filter(isSystemDark))).toEqual(table(tokens.filter(isChosenDark)));
  });

  it.each([
    ["light", LIGHT],
    ["dark", DARK],
  ])("have enough contrast in the %s theme", (_name, theme) => {
    const weak = PAIRS.filter(([front, back, least]) => contrast(theme, front, back) < least).map(
      ([front, back]) => `${front} on ${back}: ${contrast(theme, front, back).toFixed(2)}`,
    );
    expect(weak).toEqual([]);
  });
});
