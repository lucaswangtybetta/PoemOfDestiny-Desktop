import lodash from 'lodash';
import * as z from 'zod4';
import * as yaml from 'js-yaml';
import { klona } from 'klona';

Object.assign(window, { _:lodash, z, YAML:{ ...yaml,parse:yaml.load,stringify:yaml.dump }, __podKlona:klona });
