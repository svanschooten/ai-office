# ADR-007: TypeScript over Python

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

Most AI agent frameworks are Python-based (LangChain, CrewAI, AutoGen). We needed to choose a language for implementation.

## Decision

Use TypeScript despite Python's dominance in AI.

## Rationale

- **Mastra availability:** Modern TypeScript-native agent framework
- **Developer experience:** Better IDE support, type safety
- **Deployment:** Single Node.js binary, no Python environment hell
- **Ubiquity:** "Almost everyone has Node.js installed"
- **Future-proof:** Mastra is actively developed with Turso support

## Consequences

**Positive:**
- Type safety across the entire codebase
- Single runtime (Node.js vs Python + Node for GUI)
- Easier to hire/find contributors (TypeScript is popular)

**Negative:**
- Smaller ecosystem of AI libraries vs Python
- Some models/tools may lack TypeScript SDKs
- Python interop if we need Python-specific tools

## Mitigations

- Mastra provides agent primitives
- Most LLM APIs are HTTP-based (language-agnostic)
- Can spawn Python subprocesses for specific tools if needed
