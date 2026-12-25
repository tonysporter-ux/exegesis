/**
 * The validated TARGET this lab's individual-based model is checked
 * against: the Rosenzweig-MacArthur tri-trophic food chain, a standard,
 * well-studied model in theoretical ecology (logistic resource growth
 * feeding a herbivore via a Holling Type II functional response, which
 * in turn feeds a predator via the same functional-response form). This
 * is not an invented toy -- it is the textbook extension of
 * Lotka-Volterra that fixes Lotka-Volterra's well-known defect (neutral,
 * structurally-unstable cycles whose amplitude depends on initial
 * conditions) by giving the resource a carrying capacity and giving
 * consumption a saturating response instead of being linear in prey
 * density.
 *
 *   dR/dt = r*R*(1 - R/K) - a1*R*H / (1 + a1*h1*R)
 *   dH/dt = e1*a1*R*H / (1 + a1*h1*R) - a2*H*P / (1 + a2*h2*H) - m1*H
 *   dP/dt = e2*a2*H*P / (1 + a2*h2*H) - m2*P
 *
 * R = resource (producer) density, H = herbivore population, P =
 * predator population. a_i = attack rate, h_i = handling time (together
 * giving the Holling Type II saturating consumption rate), e_i =
 * conversion efficiency (energy gained per unit consumed), m_i =
 * background mortality. r, K = resource intrinsic growth rate and
 * carrying capacity.
 *
 * This module only computes the population-level target trajectory via
 * numerical integration (RK4). It does not know anything about
 * individual organisms -- that's individualModel.ts, built and
 * calibrated separately, with this module's output as the thing its
 * emergent aggregate behavior is checked against (see
 * docs/ARCHITECTURE.md for the comparison and what it actually found).
 */

export interface TriTrophicParams {
  readonly r: number;
  readonly K: number;
  readonly a1: number;
  readonly h1: number;
  readonly e1: number;
  readonly m1: number;
  readonly a2: number;
  readonly h2: number;
  readonly e2: number;
  readonly m2: number;
}

export interface TriTrophicState {
  readonly R: number;
  readonly H: number;
  readonly P: number;
}

function holling2(attackRate: number, handlingTime: number, resource: number): number {
  return (attackRate * resource) / (1 + attackRate * handlingTime * resource);
}

function derivative(state: TriTrophicState, params: TriTrophicParams): TriTrophicState {
  const { R, H, P } = state;
  const consumedByH = holling2(params.a1, params.h1, R) * H;
  const consumedByP = holling2(params.a2, params.h2, H) * P;
  const dR = params.r * R * (1 - R / params.K) - consumedByH;
  const dH = params.e1 * consumedByH - consumedByP - params.m1 * H;
  const dP = params.e2 * consumedByP - params.m2 * P;
  return { R: dR, H: dH, P: dP };
}

function addScaled(a: TriTrophicState, b: TriTrophicState, scale: number): TriTrophicState {
  return { R: a.R + b.R * scale, H: a.H + b.H * scale, P: a.P + b.P * scale };
}

/** Populations can't be negative; numerical integration with a
 * non-infinitesimal step can briefly overshoot below zero near
 * extinction. Clamped here rather than left to produce biologically
 * meaningless negative populations downstream. */
function clampNonNegative(state: TriTrophicState): TriTrophicState {
  return { R: Math.max(0, state.R), H: Math.max(0, state.H), P: Math.max(0, state.P) };
}

/** One classic 4th-order Runge-Kutta step. */
function rk4Step(state: TriTrophicState, params: TriTrophicParams, dt: number): TriTrophicState {
  const k1 = derivative(state, params);
  const k2 = derivative(addScaled(state, k1, dt / 2), params);
  const k3 = derivative(addScaled(state, k2, dt / 2), params);
  const k4 = derivative(addScaled(state, k3, dt), params);
  const sum: TriTrophicState = {
    R: k1.R + 2 * k2.R + 2 * k3.R + k4.R,
    H: k1.H + 2 * k2.H + 2 * k3.H + k4.H,
    P: k1.P + 2 * k2.P + 2 * k3.P + k4.P,
  };
  return clampNonNegative(addScaled(state, sum, dt / 6));
}

/** Integrates the tri-trophic system for `steps` steps of size `dt`,
 * returning the state at every step INCLUDING the initial state at
 * index 0 (so the result has length steps+1). */
export function integrateTriTrophic(
  params: TriTrophicParams,
  initial: TriTrophicState,
  dt: number,
  steps: number,
): TriTrophicState[] {
  const trajectory: TriTrophicState[] = [initial];
  let state = initial;
  for (let i = 0; i < steps; i++) {
    state = rk4Step(state, params, dt);
    trajectory.push(state);
  }
  return trajectory;
}
