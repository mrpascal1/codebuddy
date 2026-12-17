/**
 * Everything the About dialog says about the developer, in one place.
 * Edit the copy and links here; AboutDialog only lays them out.
 */
import photoBase64 from './developer.jpg?base64';

export type LinkIcon = 'github' | 'linkedin' | 'globe' | 'mail' | 'x' | 'instagram';

export interface DeveloperLink {
  label: string;
  /** Shown under the label, e.g. the handle or address. */
  detail: string;
  url: string;
  icon: LinkIcon;
}

export const DEVELOPER = {
  name: 'Shahid Raza Ansari',
  headline: 'Software Engineer · Kotlin, Java, compilers & dev tooling',
  location: 'Mumbai, India',
  /** Square, EXIF-free JPEG (256 px), embedded so it works offline. */
  photo: `data:image/jpeg;base64,${photoBase64}`,
  bio: [
    "Hi, I'm Shahid, a software engineer from Mumbai. I've built Android apps in Kotlin and Java since 2020, and I'm happiest close to the metal: I wrote my own programming language (FoxLang) and an embedded database for Android (ZenoDB), and I love compilers and operating systems.",
    "CodeBuddy is the tool I wanted on every large Android codebase I've worked on: one place to see how the modules, classes and DI graph really fit together.",
  ],
  links: [
    { label: 'GitHub', detail: 'mrpascal1', url: 'https://github.com/mrpascal1', icon: 'github' },
    { label: 'LinkedIn', detail: 'in/shahidans', url: 'https://www.linkedin.com/in/shahidans/', icon: 'linkedin' },
    { label: 'Website', detail: 'shahidraza.me', url: 'https://www.shahidraza.me', icon: 'globe' },
    { label: 'Email', detail: 'ansarishahid640@gmail.com', url: 'mailto:ansarishahid640@gmail.com', icon: 'mail' },
    { label: 'X', detail: '@ShahidAnsari110', url: 'https://x.com/ShahidAnsari110', icon: 'x' },
    { label: 'Instagram', detail: 'shahidraza._', url: 'https://www.instagram.com/shahidraza._/', icon: 'instagram' },
  ] satisfies DeveloperLink[],
} as const;

export const BUILT_WITH = {
  title: 'How CodeBuddy is built',
  summary:
    'One offline HTML file. Java and Kotlin are parsed in your browser by tree-sitter compiled to WebAssembly, spread across a pool of Web Workers, and laid out with ELK.',
  stack: ['TypeScript', 'React 19', 'Tailwind CSS 4', 'tree-sitter (WASM)', 'Web Workers', 'Cytoscape.js', 'ELK', 'Vite', 'Vitest', 'Playwright'],
} as const;

export const SOURCE_URL = 'https://github.com/mrpascal1/codebuddy';
