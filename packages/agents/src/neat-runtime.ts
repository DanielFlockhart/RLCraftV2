import type {
  Policy,
  PolicyObservation,
  Trainer,
  Transition,
} from "@mlcraft/core";
import type { NeatPopulation } from "./neat-learning.js";

export class NeatPolicy<B> implements Policy {
  constructor(
    private population: NeatPopulation<B>,
    private index: number,
  ) {}
  async reset(_seed: number) {
    this.population.assign(this.index);
  }
  async act(observation: PolicyObservation) {
    return this.population.act(this.index, observation);
  }
  inspectInputs() {
    return this.population.inspectInputs(this.index);
  }
  inspectModel() {
    return this.population.inspect("policy", this.index);
  }
  async close() {}
}

// Some phases report behaviour per transition, others summarise a full trial.
// Keep reward accounting, episode advancement and inspection in one place.
export abstract class NeatTrainer<
  B,
  Snapshot extends Record<string, unknown>,
> implements Trainer {
  constructor(
    protected population: NeatPopulation<B> & { checkpoint(): Snapshot },
  ) {}
  protected abstract behavior(
    index: number,
    transition: Transition,
  ): B | undefined;
  protected finishBehaviors() {}
  async observe(agentId: string, transition: Transition) {
    const index = Number(agentId.slice(agentId.lastIndexOf(":") + 1));
    this.population.observe(
      index,
      transition.reward,
      transition.won === true,
      this.behavior(index, transition),
      transition.skillExercise,
    );
  }
  async endEpisode(_episode: number) {
    this.finishBehaviors();
    this.population.endEpisode();
    return this.population.report();
  }
  async checkpoint() {
    return this.population.checkpoint();
  }
  inspectModel() {
    return this.population.inspect("trainer");
  }
}
