import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const localeDir = fileURLToPath(new URL("../src/i18n/locales/", import.meta.url));
const overrideModule = await import(new URL("../src/i18n/overrides/kidsMode.mjs", import.meta.url));
const supplemental = overrideModule.default || {};

function skipSpace(source, index) {
  while (index < source.length) {
    if (/\s/.test(source[index]) || source[index] === ",") {
      index += 1;
      continue;
    }
    if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index + 2);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) throw new Error("Unterminated comment in locale file");
      index = end + 2;
      continue;
    }
    break;
  }
  return index;
}

function readString(source, index, file) {
  const quote = source[index];
  if (quote !== '"' && quote !== "'") throw new Error(`${file}: expected a string value`);
  let cursor = index + 1;
  let value = "";
  while (cursor < source.length) {
    const char = source[cursor++];
    if (char === quote) return { value, next: cursor };
    if (char === "\\") {
      if (cursor >= source.length) break;
      const escaped = source[cursor++];
      value += `\\${escaped}`;
      if (escaped === "u") {
        value += source.slice(cursor, cursor + 4);
        cursor += 4;
      } else if (escaped === "x") {
        value += source.slice(cursor, cursor + 2);
        cursor += 2;
      }
    } else {
      value += char;
    }
  }
  throw new Error(`${file}: unterminated string value`);
}

function parseLocale(source, file) {
  const declaration = source.indexOf("export default");
  const open = source.indexOf("{", declaration);
  if (declaration < 0 || open < 0) throw new Error(`${file}: expected an exported locale object`);
  const entries = new Map();
  let cursor = open + 1;

  while (true) {
    cursor = skipSpace(source, cursor);
    if (source[cursor] === "}") break;
    const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(cursor));
    if (!match) throw new Error(`${file}: invalid locale key near offset ${cursor}`);
    const key = match[0];
    cursor = skipSpace(source, cursor + key.length);
    if (source[cursor] !== ":") throw new Error(`${file}: expected ':' after ${key}`);
    cursor = skipSpace(source, cursor + 1);
    const parsed = readString(source, cursor, file);
    if (!parsed.value.trim()) throw new Error(`${file}: empty translation for ${key}`);
    if (entries.has(key)) throw new Error(`${file}: duplicate translation key ${key}`);
    entries.set(key, parsed.value);
    cursor = parsed.next;
  }

  return entries;
}

function placeholders(value) {
  return [...value.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)]
    .map((match) => match[1])
    .sort();
}

const files = fs.readdirSync(localeDir).filter((name) => name.endsWith(".js")).sort();
if (!files.includes("en.js")) throw new Error("Missing en.js locale");
const dictionaries = new Map(files.map((name) => [
  name.slice(0, -3),
  parseLocale(fs.readFileSync(path.join(localeDir, name), "utf8"), name),
]));
const english = dictionaries.get("en");
const expectedKeys = new Set(english.keys());
const failures = [];
let supplementalCount = 0;

for (const locale of Object.keys(supplemental)) {
  if (!dictionaries.has(locale)) failures.push(`override provided for unknown locale ${locale}`);
}
for (const [locale, dictionary] of dictionaries) {
  const additions = supplemental[locale] || {};
  for (const [key, value] of Object.entries(additions)) {
    if (!expectedKeys.has(key)) failures.push(`${locale}: override has unknown key ${key}`);
    if (dictionary.has(key)) failures.push(`${locale}: override duplicates base key ${key}`);
    if (typeof value !== "string" || !value.trim()) failures.push(`${locale}: empty or invalid override for ${key}`);
    else {
      dictionary.set(key, value);
      supplementalCount += 1;
    }
  }
  for (const key of expectedKeys) {
    if (!dictionary.has(key)) {
      failures.push(`${locale}: missing ${key} (no supplemental translation)`);
      continue;
    }
    if (JSON.stringify(placeholders(dictionary.get(key))) !== JSON.stringify(placeholders(english.get(key)))) {
      failures.push(`${locale}: placeholder mismatch for ${key}`);
    }
  }
  for (const key of dictionary.keys()) {
    if (!expectedKeys.has(key)) failures.push(`${locale}: unknown key ${key}`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${dictionaries.size} locales and ${english.size} keys, including ${supplementalCount} supplemental translations; placeholders match English.`);
}
