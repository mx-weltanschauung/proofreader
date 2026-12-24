import type { DocumentPublicationBlock } from '../services/api';
import { comparePublications } from './documentVersionDiff';

self.onmessage = ({
  data,
}: MessageEvent<{ before: DocumentPublicationBlock[]; after: DocumentPublicationBlock[] }>) => {
  self.postMessage(comparePublications(data.before, data.after));
};
