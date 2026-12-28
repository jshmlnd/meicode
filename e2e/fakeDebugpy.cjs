// Stands in for a Python with debugpy in a dev container.
if (process.argv[2] === '-m') require('./fakeDebugger.cjs').talk(process.stdin, process.stdout)
