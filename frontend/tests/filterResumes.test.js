import { test } from "node:test";
import assert from "node:assert/strict";
import { filterResumes } from "../src/utils/filterResumes.js";

const resumes = [
  { id: "none", cgpa: null, skills: "JavaScript" },
  { id: "low", cgpa: "6.5", skills: "Java, SQL" },
  { id: "high", cgpa: "9.1", skills: "Java" },
];
const defaults = { minCgpa: 0, maxCgpa: 10, selectedSkills: [], sortOrder: "desc" };
const ids = (options) => filterResumes(resumes, { ...defaults, ...options }).map((r) => r.id);

test("a resume without a CGPA is shown by default, and sorted last", () => {
  assert.deepEqual(ids(), ["high", "low", "none"]);
  assert.deepEqual(ids({ sortOrder: "asc" }), ["low", "high", "none"]);
});

test("narrowing the CGPA range leaves out resumes without one", () => {
  assert.deepEqual(ids({ minCgpa: "7" }), ["high"]);
  assert.deepEqual(ids({ maxCgpa: "7" }), ["low"]);
});

test("an emptied CGPA input means no limit", () => {
  assert.deepEqual(ids({ minCgpa: "", maxCgpa: "" }), ["high", "low", "none"]);
});

test("skills match whole words and must all be present", () => {
  assert.deepEqual(ids({ selectedSkills: ["java"] }), ["high", "low"]);
  assert.deepEqual(ids({ selectedSkills: ["Java", "SQL"] }), ["low"]);
});
