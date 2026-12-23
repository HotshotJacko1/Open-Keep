// Copyright (c) 2026. Licensed under AGPLv3.
//
// Splits public/CHANGELOG.md into versions for the What's New page. The file
// keeps its own title and introduction (Keep a Changelog) for people reading it
// on GitHub; everything before the first version is left out in the app.

export interface ChangelogVersion {
  version: string;
  /** The release day as a UTC date, or null when the heading has none. */
  date: Date | null;
  /** The version's changes, in markdown. */
  body: string;
}

const VERSION_HEADING = /^## \[([^\]]+)\](?:\s*-\s*(\d{4})-(\d{1,2})-(\d{1,2}))?.*$/gm;

export const parseChangelog = (markdown: string): ChangelogVersion[] => {
  const headings = [...markdown.matchAll(VERSION_HEADING)];
  return headings.map((heading, i) => {
    const [line, version, year, month, day] = heading;
    return {
      version,
      date: year ? new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))) : null,
      body: markdown.slice(heading.index + line.length, headings[i + 1]?.index).trim(),
    };
  });
};
