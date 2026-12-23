import chalk from 'chalk';

import { error } from '../../components/icons';

export default function taskError({ title }: { title: string }, err: Error) {
  return [chalk`${error} {bold Failed to ${lcfirst(title)}}`, err.message].join('\n');
}

function lcfirst(str: string) {
  return `${str.charAt(0).toLowerCase()}${str.slice(1)}`;
}
