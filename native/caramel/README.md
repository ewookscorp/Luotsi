# caramel

The Caramel-2 voice (Caramel-2 by Cloudy, https://cloudy.so, Apache 2.0) as a Node-API module for the desktop app's
voice host, on an Apple-silicon Mac's GPU through MLX's C++ API. Our own port of caramel.py's acoustic model, vocoder
and take loop (`src/engine.cpp`); the app turns text into token ids, picks the cleanest take and masters it
(`apps/desktop/src/main/core/services/caramel`). Nothing of Python ships.

```bash
native/caramel/build.sh   # -> .build/out/caramel.node and mlx.metallib (MLX loads its kernels from beside the module)
```

It needs an Apple-silicon Mac with Xcode's command line tools (the Metal compiler), CMake 3.25+ and Node. MLX is
fetched and built from source at the tag in `CMakeLists.txt` the first time (about ten minutes); `.build/cmake` keeps
it. Elsewhere the script builds nothing and exits 0. `CARAMEL_MACOS_MIN` (default 14.0), `CARAMEL_BUILD_DIR` and
`CARAMEL_OUT` change the target and folders.

The packaged Mac app carries both files in `Resources/caramel`; a dev run (`pnpm dev`) loads them from `.build/out`.
The model itself (2.4 GB) downloads when Caramel-2 is picked in Settings › Voice.

## Checking it against caramel.py

`.github/workflows/caramel.yml` builds the module, has caramel.py make takes of a few lines (`test/reference.py`)
and compares the module's takes from the same weights, text, voice and seed (`test/parity.mjs`), then profiles both
(`test/bench.py`, `CARAMEL_PROFILE=1`). The same by hand on a Mac, with caramel.py's checkout and the weights:

```bash
python3 -m venv /tmp/cv && /tmp/cv/bin/pip install -r <caramel-2>/requirements.txt
/tmp/cv/bin/python native/caramel/test/reference.py <caramel-2> <weights> /tmp/caramel-ref
node native/caramel/test/parity.mjs native/caramel/.build/out/caramel.node <weights> /tmp/caramel-ref
```
