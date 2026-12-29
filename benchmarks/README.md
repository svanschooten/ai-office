# Benchmark results of others

Results that people measured with their own models and offices, one file per run. They are on [the website](https://svanschooten.github.io/ai-office/benchmarks/), and offices fetch them from there. The runs of the project itself are in [packages/core/benchmarks](../packages/core/benchmarks) and come with the office.

## Add yours

1. Run it: `ai-office benchmark run --rounds 3`. [How the benchmark works](../docs/testing.md#benchmark).
2. Read what gets public: `ai-office benchmark share <id>` shows all of it and sends nothing.
3. Open [a new file in this folder](https://github.com/svanschooten/ai-office/new/master/benchmarks) and name it `<id>.json`. Paste the content of `~/.ai-office/benchmarks/<id>.json`, and let GitHub open the pull request.

Rather not make a pull request? Paste the file in [the form](https://github.com/svanschooten/ai-office/issues/new?template=benchmark.yml).

## What is checked

- The pull request only adds results, and changes nothing else.
- Each is valid, at most 1 MB, and its name is its id.
- It isn't there already.
- For a swap, the run it is compared with is shared too.

Nobody can check whether a result is true. How many rounds it has, and who sent it if they want that shown, tell how much it says: [how to read the results](../docs/testing.md#read-the-results).
