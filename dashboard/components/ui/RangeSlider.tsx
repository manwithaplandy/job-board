"use client";

import type { CSSProperties } from "react";
import { Slider, type SliderRangeProps } from "@astryxdesign/core/Slider";

/**
 * Astryx's range Slider, with each thumb's press area ending half way to the other thumb
 * (components/ui/range-slider.css).
 *
 * Astryx gives a press to whichever thumb is under the pointer, and draws the upper thumb over
 * the lower one, so once the two 20px thumbs (or their 44px targets, theme `slider-thumb`) came
 * within about 12px of each other a press on the lower thumb's own disc grabbed the upper one,
 * with a mouse and with a finger. Here each thumb is clipped at the midpoint between the two
 * centres (the midpoint comes from the values, as `--range-half-gap`): a press on a thumb's own
 * disc is that thumb's while the discs are apart, and where they overlap the nearer centre
 * wins. Two thumbs on one value split at their shared centre, and Astryx gives a press there to
 * the thumb on the side of the first movement. Hit-testing, not events, so mouse, finger and
 * pen behave alike; the keyboard is Astryx's, unchanged.
 */
export function RangeSlider(props: SliderRangeProps) {
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const span = max > min ? max - min : 1;
  const halfGap = Math.max(0, (props.value[1] - props.value[0]) / span / 2);
  return (
    <div className="range-slider" style={{ "--range-half-gap": halfGap } as CSSProperties}>
      <Slider {...props} />
    </div>
  );
}
