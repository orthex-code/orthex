/**
 * The sample project every live session starts with: the code of infra/sandbox/sample-project with its own
 * README and package.json description (no shell, no sandbox here; browser-tools.test.ts checks both).
 * Its test fails: isLeapYear treats 1900 as a leap year.
 */
export const SAMPLE_PROJECT: Record<string, string> = {
  "package.json": "{\n  \"name\": \"orthex-live-sample\",\n  \"version\": \"1.0.0\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"description\": \"Sample project for the live Orthex agent in the browser.\",\n  \"scripts\": {\n    \"test\": \"node --test\"\n  }\n}\n",
  "README.md": "# Orthex live sample\n\nA tiny project for trying Orthex in your browser. Its test fails: `isLeapYear` treats 1900 as a leap year.\nAsk Orthex to fix it, or open your own folder with OPEN FOLDER.\n\nHere Orthex can read and edit files but cannot run commands, so it cannot run `npm test`. Download your changes with DOWNLOAD CHANGES, or use the Orthex CLI or desktop app to run tests.\n",
  "src/date.js": "/** True when `year` is a leap year in the Gregorian calendar. */\nexport function isLeapYear(year) {\n  return year % 4 === 0;\n}\n\n/** Number of days in `month` (1-12) of `year`. */\nexport function daysInMonth(year, month) {\n  if (month === 2) return isLeapYear(year) ? 29 : 28;\n  return [4, 6, 9, 11].includes(month) ? 30 : 31;\n}\n",
  "test/date.test.js": "import { test } from \"node:test\";\nimport assert from \"node:assert/strict\";\nimport { daysInMonth, isLeapYear } from \"../src/date.js\";\n\ntest(\"leap years\", () => {\n  assert.equal(isLeapYear(2024), true);\n  assert.equal(isLeapYear(2000), true);\n  assert.equal(isLeapYear(1900), false);\n  assert.equal(isLeapYear(2023), false);\n});\n\ntest(\"days in February\", () => {\n  assert.equal(daysInMonth(2024, 2), 29);\n  assert.equal(daysInMonth(1900, 2), 28);\n});\n",
};
