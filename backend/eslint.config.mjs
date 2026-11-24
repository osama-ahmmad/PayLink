import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import globals from 'globals';

export default [
  {
    ignores: ['node_modules/**', 'dist/**', 'coverage/**'],
  },

  {
    files: ['src/**/*.js', 'test/**/*.js'],

    languageOptions: {
      parser: babelParser,

      parserOptions: {
        requireConfigFile: true,

        babelOptions: {
          configFile: './.babelrc',
        },
      },

      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },

    rules: {
      ...js.configs.recommended.rules,

      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
    },
  },
];
