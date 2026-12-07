import type { UploadScanner } from '../ports';

export class NoopUploadScanner implements UploadScanner {
  async scan(): Promise<'CLEAN'> { return 'CLEAN'; }
}
