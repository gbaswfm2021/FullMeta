const solvers = new Map([
  ['acoustic-1d', () => import('./1d/js/solver.js')],
  ['acoustic-2d', () => import('./2d/js/solver.js')],
]);

self.onmessage = async ({data}) => {
  try {
    const load = solvers.get(data.profileId);
    if (!load) throw new Error('Unknown acoustic profile: ' + data.profileId);
    const {sweep} = await load();
    const samples = sweep(data.model,
      done => self.postMessage({done}),
      (slice,count) => self.postMessage({slice,count}));
    self.postMessage({samples});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
