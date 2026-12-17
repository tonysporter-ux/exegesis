# Physical substrate experiment (stage 1)

The browser demo is an **experiment**, not a star/planet generator. `src/physics/cloud-lab.ts` advances two initially irregular clouds in three dimensions. The seed is read only when creating initial positions and velocities; afterward forces alone determine trajectories.

## Physical model

- Pairwise attractor: softened Newtonian gravitational potential, `-G*m1*m2/sqrt(r^2+eps^2)`.
- Close contact: finite-range elastic linear repulsion with potential `k*overlap^2/2`. This is a coarse contact approximation, **not** atomic chemistry or SPH gas pressure.
- Fixed step symplectic velocity-Verlet integrator. Equal/opposite pair forces preserve linear momentum to floating point precision. Finite `dt` means energy is approximately, not exactly, conserved.
- Dimensionless simulation units, not calibrated astrophysical mass/length/time scales. No collision-driven sticking, radiative cooling, shocks, magnetic fields, orbital accretion or self-consistent stars yet. Spontaneous long-lived structures are not guaranteed.

## Run

`npm install && npm run dev` then open Vite's local address. Use pause, step, seed, particle count and zoom. Run `npm test`, `npm run typecheck`, `npm run build` for checks.

## Validation and next steps

Track total mass, momentum and energy drift; test time step sensitivity and compare two-body orbits to reference solutions. The same particle state powers both macro view and individual particle view (zoom never invents detail). Next: a proper gas solver (SPH or finite volume), cooling and compression, adaptive resolution that enforces conservation across refinement, then gravitational collapse benchmarks. Do not label a density peak a star without physical criteria.

The existing IAS and narrative scaffolding remain intact and separate during evaluation. Integration should be a subsequent, reviewed architecture decision, rather than quietly redefining the IAS.
