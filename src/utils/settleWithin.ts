/** The promise's value, or the fallback once `ms` pass first: for a read the answer can do without. */
export const settleWithin = async <T>({ promise, ms, fallback }: { promise: Promise<T>; ms: number; fallback: T }): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
};
