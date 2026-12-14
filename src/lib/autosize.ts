// Copyright (c) 2026. Licensed under AGPLv3.

const queue = new Set<HTMLTextAreaElement>();

const flush = () => {
  const textareas = [...queue].filter((el) => el.isConnected);
  queue.clear();
  // All the writes, then all the reads, then all the writes: one layout for the
  // whole batch. Taking each textarea in turn makes the browser lay out the
  // page again for every row, which takes seconds on a long checklist.
  for (const el of textareas) el.style.height = "auto";
  const heights = textareas.map((el) => el.scrollHeight);
  textareas.forEach((el, i) => {
    el.style.height = `${heights[i]}px`;
  });
};

/** Makes a textarea as tall as its text, together with every other one queued before the next paint. */
export const queueAutosize = (el: HTMLTextAreaElement | null): void => {
  if (!el) return;
  if (queue.size === 0) queueMicrotask(flush);
  queue.add(el);
};
