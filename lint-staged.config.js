export default {
  '*.{js,mjs,cjs,ts}': ['eslint --fix', 'prettier --write'],
  '*.{json,md}': 'prettier --write',
  '*': () => 'npm test',
};
