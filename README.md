# AI Driving School: cars that learn to drive by evolution

Cars start with random "brains" and crash almost immediately. In each new generation the best drivers become the parents. After about 5–20 generations, depending on the track, the cars drive full laps on their own. Nobody ever programs *how* to drive.

## How to run it
Open `index.html` in Chrome, Edge or Firefox. You don't need to install anything or use the internet. Copy the **whole folder**; the page needs every file in it.

**Views** (toolbar): **3D** (drag to rotate, scroll to zoom), **Chase cam** (follows the leading car), and **2D map** (top-down). Drawing your own track always uses the 2D map. If a computer can't show 3D graphics, the page switches to the 2D map automatically.

Keyboard: **Space** pauses or resumes, **N** skips to the next generation, **Esc** cancels drawing a track.

## Race the AI 🏁
After training for a while, click **🏁 Race the AI** to drive a car yourself against the brains your AI has trained.

- **Controls:** **↑ / W** gas, **↓ / S** brake, **← → / A D** steer. **Space** pauses.
- **Your opponents** are the best brain ever plus the top brains from the last generation, so the more you train, the tougher they get.
- **AI level:** *Easy* and *Normal* run the AI in slow motion (60% and 80% speed); *Hard* is full speed and very difficult to beat. With 3 laps on *Wiggly*, expect roughly 40 s on Easy, 30 s on Normal and 22 s on Hard.
- **Crashes:** cars are ghosts, so they can't bump each other. Hitting a wall puts you back at the last checkpoint after a short pause, and the AI follows the same rule.
- **Discussion:** the AI drives the same way every time and never gets tired, but it only knows what it practised. Train it on one track and race it on another. Who wins now?

## How it works (explanation for students)

| Idea | In the game |
|---|---|
| **Sensors** | Each car shoots 7 "laser" rays and measures how far away the walls are, plus its own speed. That is all it can "see". |
| **Neural network (brain)** | 8 inputs → 6 hidden neurons → 2 outputs (**steer** left/right, **gas**/brake). The brain is just a list of numbers called *weights*. |
| **Reward / fitness** | The track has invisible checkpoints. Fitness = how many checkpoints you drove through, in order. Turn on *Show checkpoints* to see them. |
| **Selection** | When a generation ends, cars with higher fitness are more likely to become parents. |
| **Crossover** | A child takes some neurons from one parent and the rest from the other. |
| **Mutation** | A few weights get small random changes. Sometimes this makes a car better by luck. |
| **Elitism** | The 2 best brains are copied unchanged (blue cars), so the AI never forgets what it learned. |

A car dies if it hits a wall or doesn't reach a new checkpoint for 3 seconds. A generation ends when all cars are dead or the time limit runs out.

> **Is this "reinforcement learning"?** It belongs to the same family: the AI learns only from a reward score, never from examples of correct driving. The method used here is **neuroevolution**, also called a *genetic algorithm*. It learns across *generations* of many cars. Classic RL (such as Q-learning) has one agent that improves during its own life. Neuroevolution is much easier to see and explain, which makes it ideal for a classroom.

## Experiments for students
1. **Watch the first generations.** At first most cars spin or crash. When does the first car finish a lap? Look at the chart.
2. **Mutation rate 0%.** Click *Start over* and train. Does it get stuck? Why do we need randomness?
3. **Mutation rate 50% with size 1.5.** What happens to the *average* line? (Too much change destroys good brains.)
4. **Population 10 vs 200.** Which learns in fewer generations? Which is faster in real time?
5. **Hidden neurons 2 vs 16.** Does a bigger brain always learn better?
6. **Generalisation.** Train on *Wiggly*, then switch to *Expert* or a track you drew yourself. Can it drive a track it has never seen? (A dashed line marks the switch on the chart.)
7. **Draw your own track.** Make it as hard as you can. What kind of corner does the AI find hardest?
8. **Read the brain.** Watch the "Leader's brain" panel while the car turns. Which sensors light up before it steers?
9. **Share brains.** *Save best brain* downloads a `.json` file. Give it to a classmate, who can use *Load brain* to race it on their track.

## For the curious: where's the code?
- `sim.js` holds the AI: sensors, the neural network (`class Brain`), the car physics, the reward, and the genetic algorithm (`nextGeneration`). It is about 300 lines with comments.
- `index.html` holds the buttons, the 2D map and the charts.
- `race.js` holds the race mode: starting grid, laps, positions. Your car uses the same physics as the AI cars; only the driver is different.
- `view3d.js` turns the same flat simulation into a 3D scene. The cars still "think" in 2D; 3D is only how we look at them.
- `lib/three.min.js` is the [three.js](https://threejs.org) 3D library (MIT licence), included so the project works offline.

Things to change in `sim.js`: `RAY_ANGLES` (give the car more or fewer eyes), `MAX_SPEED`, `TURN`, and the fitness line in `Car.update()`. For example, what happens if you also reward speed?
