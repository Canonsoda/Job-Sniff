const toNumber = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isNaN(n) ? fallback : n;
};

/**
 * Filter and sort search results. Returns a new array.
 *
 * Plenty of resumes list no CGPA, so those are only left out once the range is
 * actually narrowed from 0-10. An emptied input counts as "no limit".
 */
export const filterResumes = (results, { minCgpa, maxCgpa, selectedSkills, sortOrder }) => {
  const min = toNumber(minCgpa, 0);
  const max = toNumber(maxCgpa, 10);
  const rangeNarrowed = min > 0 || max < 10;

  return results
    .filter((res) => {
      const cgpa = parseFloat(res.cgpa);
      // NaN fails both comparisons, which drops a missing CGPA as intended
      if (rangeNarrowed && !(cgpa >= min && cgpa <= max)) return false;

      // Compare whole skills, not substrings - "Java" must not match "JavaScript"
      const skills = (res.skills || "").split(",").map((s) => s.trim().toLowerCase());
      return selectedSkills.every((skill) => skills.includes(skill.trim().toLowerCase()));
    })
    .sort((a, b) => {
      const x = parseFloat(a.cgpa);
      const y = parseFloat(b.cgpa);
      // No CGPA goes last in either direction
      if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) - Number.isNaN(y);
      return sortOrder === "asc" ? x - y : y - x;
    });
};
