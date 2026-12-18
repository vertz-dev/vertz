// `vtz run test:integration` sets VERTZ_TEST_INTEGRATION=1 to run the *.local.ts tests,
// which start real servers and stay out of the default (CI) run.
const integration = process.env.VERTZ_TEST_INTEGRATION === '1';

export default {
  test: {
    timeout: 120000,
    ...(integration && { include: ['**/*.local.ts'] }),
  },
};
