# ADR-009: Backend Abstraction for Multi-Provider

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

Users want flexibility in LLM providers (local Ollama, cloud OpenAI, self-hosted vLLM).

## Decision

Abstract LLM access through a common interface with provider-specific implementations.

## Rationale

- **Flexibility:** Users choose based on cost, privacy, performance
- **Fallback:** Can fall back to secondary provider if primary fails
- **Testing:** Easy to mock backends for testing

## Consequences

**Positive:**
- Not locked into single provider
- Can mix providers (CEO on GPT-4, workers on local model)
- Easy to add new providers

**Negative:**
- Lowest common denominator (some provider features may not be exposed)
- Configuration complexity

## Supported Providers

| Provider | Type | Use Case |
|----------|------|----------|
| Ollama | Local | Privacy, cost, development |
| OpenAI | Cloud | Quality, speed |
| Anthropic | Cloud | Quality, reasoning |
| vLLM | Self-hosted | Scale, customization |
