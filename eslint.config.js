import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const typeDeclarations = [
  'type',
  'interface',
  {
    selector:
      ':matches(ExportNamedDeclaration, ExportDefaultDeclaration)[declaration.type=/^(TSTypeAliasDeclaration|TSInterfaceDeclaration)$/]',
  },
];

const topLevelConst = {
  selector:
    ':matches(VariableDeclaration[kind="const"], ExportNamedDeclaration[declaration.type="VariableDeclaration"][declaration.kind="const"])[parent.type="Program"]',
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**/*.test.ts'],
    languageOptions: { globals: globals.jasmine },
  },
  eslintConfigPrettier,
  {
    plugins: { '@stylistic': stylistic },
    rules: {
      curly: ['error', 'all'],
      '@stylistic/no-multiple-empty-lines': ['error', { max: 1 }],
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: ['block-like', 'do'], next: '*' },
        { blankLine: 'always', prev: '*', next: 'return' },
        {
          blankLine: 'always',
          prev: '*',
          next: typeDeclarations,
        },
        {
          blankLine: 'always',
          prev: typeDeclarations,
          next: '*',
        },
        { blankLine: 'always', prev: topLevelConst, next: topLevelConst },
      ],
    },
  },
);
