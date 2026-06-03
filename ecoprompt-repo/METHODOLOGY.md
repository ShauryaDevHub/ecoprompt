# Methodology & Uncertainty

## Energy calculation chain

```
Exact tokens (Claude Code JSONL)
  or estimated tokens (claude.ai DOM, chars ÷ 4)
         ↓
CO₂ (mg) = (tokIn × f.input + tokOut × f.output +
             tokCC × f.cacheCreate + tokCR × f.cacheRead)
           ÷ 1,000,000 × 1,000
         ↓
AI Debt = cumulative CO₂ (mg) ÷ 21,772,000 mg per tree
```

## Why output tokens cost 6× input

During **prefill** (reading your prompt), the GPU processes all input tokens simultaneously — parallel, fast, cheap.

During **decode** (generating the reply), each token requires a full sequential forward pass through the model. Token N depends on token N-1. This cannot be parallelised. This is called autoregressive decoding and it is why output tokens are 6× more expensive than input tokens.

## Why cache reads are 10× cheaper than fresh input

When context is cached, the GPU skips recomputing the attention keys and values for those tokens. It reads pre-computed matrices instead. This is called KV caching. Cache read tokens still cost energy (reading the stored matrices, running attention over them) but at roughly 10% of the cost of processing them fresh.

The consequence: long Claude Code sessions become increasingly efficient per message as the cache grows. But at 2M+ cache read tokens per session, even cheap tokens add up.

## Why GPU-only measurements undercount by 1.72×

The Google paper (Elsworth et al. 2025) measured all four components of datacenter energy:

```
Active GPU:       58% of total  ← what every prior study measured
CPU & DRAM:       24%           ← runs the server the GPU sits in
Idle machines:    10%           ← reserved capacity for availability
PUE overhead:      8%           ← cooling, power conversion, lighting
─────────────────────────────────
Total:           100%           ← 1 ÷ 0.58 = 1.72× GPU-only
```

Applying the 1.72× multiplier to GPU-only benchmarks gives full-stack energy.

## What we cannot know

**GPU model:** Anthropic has never disclosed inference hardware. H100 SXM (700W TDP) is assumed based on AWS p5 instances and industry standard for frontier model inference in 2025/2026. Could be A100 (43% less) or H200 (43% more).

**Batch size:** The GPU serves many users simultaneously. Energy per token scales inversely with batch size — a batch of 64 costs 64× less per user than a solo request. Real batch sizes are operational secrets.

**Datacenter location:** claude.ai resolves to AS399358 (Anthropic PBC) via Anycast — the same IP is announced from multiple locations simultaneously. Physical datacenter cannot be determined per-request.

**Renewable energy mix:** Anthropic has stated a target of 70%+ renewable sourcing but no verified disclosure exists.

## Carbon intensity choice

`0.287 kgCO₂/kWh` is the AWS US regional average from Jegham et al. 2025, consistent with Carbonlog by CNaught. This is more specific than the IEA global average (0.233) because Anthropic's infrastructure is on AWS US, but it does not account for renewable procurement.

If Anthropic achieves 90%+ renewable sourcing, the real intensity could be ~0.05 kgCO₂/kWh. If servers are primarily in Virginia (SERC grid, coal/gas mix), it could be ~0.35. Our 0.287 is a reasonable midpoint given available information.

## Compounding uncertainty

```
Token count (claude.ai):  ±20%
GPU model:                ±50%
Batch size:               ±50%
Carbon intensity:         ±50%
─────────────────────────────
Total CO₂ (claude.ai):    ±200–300%
Total CO₂ (Claude Code):  ±60%  (tokens exact, energy model uncertain)
```

These are order-of-magnitude estimates. They are useful for:
- Identifying which token types drive most cost
- Comparing relative usage over time
- Advocacy for Anthropic to publish real data

They are **not suitable for:**
- Regulatory carbon reporting
- Precise organisational emissions inventories
- Comparison with other companies' published figures
