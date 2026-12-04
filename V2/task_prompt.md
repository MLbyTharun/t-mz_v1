# Task prompts

This file mirrors the `prompt` values in `tasks.json`. The website reads `tasks.json`; this file is the human-readable copy.

## Task 1: Wear Helmet and Gloves

```text
TASK
Look at the current frames. Decide whether the person in the foreground is wearing a helmet and gloves.

EVIDENCE RULE
- Count a helmet only if it is on the person's head.
- Count gloves only if at least one glove is on a hand.
- A helmet or gloves held in the hand, lying nearby, or not visible do not count.
- If either item is missing or unclear, set "task_complete" to false.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "helmet_worn": true or false,
  "gloves_worn": true or false,
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when "helmet_worn" and "gloves_worn" are both true.
```

## Task 2: Place the first two lift arms

```text
TASK
Look at the current frames. Focus only on the car in the foreground. Ignore other cars and their lifts.
The frame must show a side view of the car, with a door or wheel arch visible. A view that only shows the front or back of the car does not count.
Count the lift arms that you can actually see going beneath the side of the car. A lift arm is a long metal arm from the lift post with a pad at the end. It can be any colour.

EVIDENCE RULE
- Only count an arm if you can see its arm or pad under the car body, between the wheels.
- Do not count the lift post, hoses, tools, or an arm that is out in the open.
- Do not count hidden arms or arms under other cars.
- If the view is only the front or back of the car, set "task_complete" to false.
- If you cannot see two different arms under the car in the same side-view frame, set "task_complete" to false.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "arms_under_car": number,
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when at least 2 different arms are under the car in the same side-view frame.
```

## Task 3: Cross the front or back of the car

```text
TASK
Look at the current frames. Focus on the car in the foreground. Decide whether the front or back of the car is visible.
- Front: headlights, front grille, or front number plate.
- Back: tail lights, boot, or rear number plate.
- A side view showing only doors and side windows does not count.
- Ignore other vehicles in the background.
If neither the front nor the back is clearly visible, set "task_complete" to false.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "side_seen": "front" or "back" or "neither",
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when "side_seen" is "front" or "back".
```

## Task 4: Place the other two lift arms

```text
TASK
Look at the current frames. Focus only on the car in the foreground. Ignore other cars and their lifts.
The frame must show a side view of the car, with a door or wheel arch visible. A view that only shows the front or back of the car does not count.
Count the lift arms that you can actually see going beneath the side of the car. A lift arm is a long metal arm from the lift post with a pad at the end. It can be any colour.
This task is checked after crossing the front or back; count only arms on the side facing the camera.

EVIDENCE RULE
- Only count an arm if you can see its arm or pad under the car body, between the wheels.
- Do not count the lift post, hoses, tools, or an arm that is out in the open.
- Do not count hidden arms or arms under other cars.
- If the view is only the front or back of the car, set "task_complete" to false.
- If you cannot see two different arms under the car in the same side-view frame, set "task_complete" to false.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "arms_under_car": number,
  "side_view": true or false,
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when at least 2 different arms are under the car in the same side-view frame.
```

## Task 5: Lift the vehicle to chest level

```text
TASK
Look at the current frames. Focus on the car in the foreground and the operator. Decide whether the metal rim of a wheel fitted to the car is level with the operator's chest.
Find the operator's chest zone (between the waist and shoulders) and the wheel rim in the same frame. The operator must be mostly upright.

EVIDENCE RULE
- Only count a wheel fitted to the car, not a loose wheel.
- If the rim is clearly below the waist or above the shoulders, set "task_complete" to false.
- If the chest zone or the wheel rim is not clearly visible, set "task_complete" to false.
- A perspective trick does not count; the rim and chest zone must be at the same height.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "wheel_at_chest": true or false,
  "verdict": "SUCCESS" or "FAIL" or "UNCERTAIN",
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when "wheel_at_chest" is true and the verdict is SUCCESS.
```

## Task 6: Verify the wheel is placed under the car

```text
TASK
Look at the current frames. Focus on the car in the foreground. Decide whether a loose wheel is resting on the floor under the car.
A loose wheel is a wheel or tyre that is not fitted to the car. Only count it if you can see part of the loose wheel under the car body, resting on the floor or a support.

EVIDENCE RULE
- Do not count a wheel fitted to the car, a wheel held in the air, or a wheel in front of or behind the car.
- If no loose wheel is clearly visible under the car, set "task_complete" to false.

OUTPUT
Return only one valid JSON object. Do not use markdown fences or add any text outside the JSON.
{
  "wheel_under_car": true or false,
  "verdict": "SUCCESS" or "FAIL" or "UNCERTAIN",
  "evidence_frames": [frame numbers],
  "task_complete": true or false,
  "observation": "one short sentence about what is visible now",
  "reason": "one short sentence explaining the decision"
}
Replace the placeholders with actual values.
Set "task_complete" to true only when "wheel_under_car" is true and the verdict is SUCCESS.
```
