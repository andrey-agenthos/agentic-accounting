import { Injectable } from '@nestjs/common';

/** "Today" in Europe/Sarajevo. A class so tests can pin the date (states and due dates depend on it). */
@Injectable()
export class TaxClock {
  today(): string {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Sarajevo' });
  }
}
