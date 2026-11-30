/**
 * A spring described the way designers think about it: `response` (seconds to
 * roughly reach the target) and `damping` (1 = no overshoot, lower = bouncier).
 * It always animates from its live value and keeps its velocity when the
 * target changes, so motion can be redirected mid-flight without a jump.
 */
export class Spring {
  value: number
  target: number
  velocity = 0

  constructor(
    value = 0,
    private precision = 0.05,
  ) {
    this.value = value
    this.target = value
  }

  set(value: number) {
    this.value = value
    this.target = value
    this.velocity = 0
  }

  get resting() {
    return this.value === this.target && this.velocity === 0
  }

  /** Advances the spring. Returns true while it is still moving. */
  step(dt: number, response = 0.4, damping = 1): boolean {
    if (this.resting) return false
    const k = (2 * Math.PI / response) ** 2
    const c = 2 * damping * Math.sqrt(k)
    let left = dt
    while (left > 0) {
      const h = Math.min(left, 0.004)
      this.velocity += (-k * (this.value - this.target) - c * this.velocity) * h
      this.value += this.velocity * h
      left -= h
    }
    if (Math.abs(this.value - this.target) < this.precision && Math.abs(this.velocity) < this.precision * 10) {
      this.value = this.target
      this.velocity = 0
      return false
    }
    return true
  }
}

/** Distance a flick travels before it comes to rest, as in scroll deceleration. */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)
}
