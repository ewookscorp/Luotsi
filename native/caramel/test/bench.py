"""Where caramel.py's time goes on one line, split as the module's CARAMEL_PROFILE splits it, and (with a third
argument) its first patch's arrays as the module's CARAMEL_DUMP writes them: python bench.py <caramel-2> <weights> [dump dir]."""
import sys, time
from pathlib import Path

repo, weights = map(Path, sys.argv[1:3])
dump_dir = Path(sys.argv[3]) if len(sys.argv) > 3 else None
sys.path.insert(0, str(repo))
import mlx.core as mx
import caramel
import numpy as np


def dump(name, a):
    if dump_dir:
        dump_dir.mkdir(parents=True, exist_ok=True)
        np.array(a.astype(mx.float32), dtype=np.float32).tofile(dump_dir / f"{name}.f32")

engine = caramel.CaramelEngine(weights)
print("device", mx.default_device(), flush=True)
for run in range(2):
    t0 = time.perf_counter()
    lm_h, res_h, prefix_cond, caches, prefix_len, cap, cache_len = engine._prepare_prefix("Done. I booked the table for Friday evening.", "caramel-2-female", "normal", "cosine125_180")
    m = engine.model
    mx.random.seed(697)
    dts, ws, t_embs, zero = engine._get_schedule(16, "cosine125_180")
    flow_step, ar_step = engine._get_flow_step(1), engine._get_ar_step(cache_len, 1)
    noise = mx.random.normal((cap, 1, engine.patch_size, engine.feat_dim), dtype=mx.bfloat16)
    mx.eval(lm_h, res_h, prefix_cond, noise, *caches)
    if run == 0:
        dump("rope", engine.model.base_lm._rope.cos)
        dump("text_emb", engine.model.base_lm.embed_tokens(mx.array([engine.tokenizer.encode("Done. I booked the table for Friday evening.") + [caramel.AUDIO_START_ID]], dtype=mx.int32)))
        dump("lm_h", lm_h)
        dump("res_h", res_h)
    prefill = time.perf_counter() - t0
    flow = step = 0.0
    n = 0
    for i in range(cap):
        t = time.perf_counter()
        mu = mx.concatenate([m.lm_to_dit_proj(lm_h), m.res_to_dit_proj(res_h)], axis=-1).reshape(1, 2, -1)
        both_mu = mx.concatenate([mu, mx.zeros_like(mu)], axis=0)
        cp = m.estimator.cond_proj(prefix_cond)
        both_cond = mx.concatenate([cp, cp], axis=0)
        x = noise[i]
        for j in range(zero, 16):
            x = flow_step(x, both_mu, t_embs[j], both_cond, ws[j], dts[j])
            if run == 0 and i == 0 and j == zero:
                dump("flow0", x)
        mx.eval(x)
        if run == 0 and i == 0:
            dump("mu", both_mu)
            dump("pred0", x)
        flow += time.perf_counter() - t
        t = time.perf_counter()
        out = ar_step(lm_h, x, mx.array(prefix_len + i, dtype=mx.int32), *caches)
        stop, lm_h, res_h, caches = out[0], out[1], out[2], out[3:]
        prefix_cond = x
        mx.eval(stop, lm_h, res_h, *caches)
        step += time.perf_counter() - t
        n += 1
        if i > 2 and int(stop[0].item()) == 1:
            break
    print(f"caramel.py: {n} patches, prefill {prefill*1000:.0f} ms, flow {flow*1000:.0f} ms, step {step*1000:.0f} ms", flush=True)
