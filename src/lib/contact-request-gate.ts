export function createContactRequestGate() {
  let revision = 0;
  return {
    start() {
      const current = ++revision;
      return () => current === revision;
    },
    invalidate() {
      revision += 1;
    },
  };
}
