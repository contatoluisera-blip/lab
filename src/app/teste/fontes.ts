import { Anton, Herr_Von_Muellerhoff } from 'next/font/google';

// Os títulos do teste seguem o desenho do logo: bloco pesado com uma palavra manuscrita por cima.
export const anton = Anton({ weight: '400', subsets: ['latin'], variable: '--fonte-bloco' });
export const manuscrita = Herr_Von_Muellerhoff({ weight: '400', subsets: ['latin'], variable: '--fonte-script' });
