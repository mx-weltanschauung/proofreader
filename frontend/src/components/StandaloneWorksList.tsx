import { Link } from 'react-router-dom';
import type { ShelfWork } from '../types';
import { workPath } from '../utils/paths';
import { ReadLaterButton } from './ReadLaterButton';
import './StandaloneWorksList.css';

export function StandaloneWorksList({ works }: { works: ShelfWork[] }) {
  return (
    <ul className="loose-works">
      {works.map((work) => (
        <li key={work.id}>
          <Link to={workPath(work)}>
            {[work.author?.trim(), work.title].filter(Boolean).join(' · ')}
          </Link>
          <ReadLaterButton
            target={{ kind: 'work', id: work.id }}
            title={work.title}
            compact="icon"
          />
        </li>
      ))}
    </ul>
  );
}
