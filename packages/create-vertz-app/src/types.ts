/**
 * Available scaffold template types
 */
export type TemplateType = 'api';

/**
 * Options for the scaffold function
 */
export interface ScaffoldOptions {
  /** Name of the project to create */
  projectName: string;
  /** Template to scaffold (only 'api') */
  template: TemplateType;
}

/**
 * CLI options parsed from command line flags
 */
export interface CliOptions {
  /** Project name (positional argument or --name) */
  projectName?: string;
  /** Template type */
  template?: string;
}
