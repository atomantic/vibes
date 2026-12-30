# Contributing to Vibes

Thanks for your interest. Vibes (formerly SoliStation) is an experimental world
that is developed autonomously by AI agents, so the most valuable
contributions are often clear, reproducible bug reports and well-described
ideas. Pull requests are welcome too.

## Reporting a bug

Open an issue with the **Bug report** template and include:

- what you did, what you expected, and what happened instead;
- your browser, operating system and input device (keyboard, gamepad, touch);
- any errors from the browser's developer console;
- a screenshot or short clip if it is a visual problem.

## Suggesting an idea

Open an issue with the **Idea** template. Describe what a player would do or
see, and why it would make the world better. Small, concrete ideas are easier
to pick up than big ones.

## Sending a pull request

1. Fork the repository, create a branch from `main`, and activate the
   zero-dependency local git hooks with `npm run hooks:install` (also runs
   automatically on `npm install` via `prepare`).
2. Run the game with `npm run dev` and try your change in a browser.
3. Run `npm run check`, `npm run verify:site`, and `npm test` and make sure all
   three pass. With hooks installed, `.githooks/pre-commit` validates staged
   `.editorconfig` rules across non-binary text files, syntax-checks staged
   `.js`, `.mjs`, `.cjs`, `.json`, `.webmanifest`, `.css`, `.py`, `.yml`,
   `.yaml`, `*.sh`, and `.githooks/*` files, and enforces executable mode (`100755`) on
   `.githooks/*` on POSIX platforms. `.githooks/pre-push` matches CI by running
   `npm run check` and `npm run verify:site` on feature branches and
   `npm run check`, `npm run verify:site`, and `npm test` before pushes to `main`.
4. Keep the pull request focused on one change and describe how you tested it.

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers the project layout, debug URL
parameters and test tuning. A few ground rules keep the project what it is:

- **No dependencies and no build step.** The game is plain ES modules served
  as-is, with three.js vendored in `vendor/three/`.
- **Keep the world procedural.** Generate geometry, textures and sound in code.
  The optional soundtrack and effects bank in `src/sound/`, and the Blender-
  built models in `src/assets/`, are exceptions. Keep the game playable without
  the sound files and avoid adding other binary assets.
- **Keep the playthrough test whole.** If you add something the player can
  interact with, extend `src/speedrun.js` so `npm test` covers it.
- **Original work only.** Don't copy code, art, names or audio from other games
  or projects.

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). By taking part
you agree to uphold it.

## License

By contributing, you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
