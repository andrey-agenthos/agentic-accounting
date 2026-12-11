import { locationsList, municipalitiesList, type Location, type Municipality } from '@sp/contracts';
import { api } from './client';

/** Reference data: the live places and the municipalities (with the 3-digit code) an entrepreneur can be registered in. */
export const fetchLocations = (): Promise<Location[]> => api.call(locationsList, {});
export const fetchMunicipalities = (): Promise<Municipality[]> => api.call(municipalitiesList, {});
