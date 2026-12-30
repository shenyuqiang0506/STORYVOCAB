import './theme.css';
import './styles.css';
import {createRoot} from 'react-dom/client';
import {Admin} from './Admin';
import {ChunkBoundary} from './lazy';

createRoot(document.getElementById('root')!).render(
    <ChunkBoundary><Admin/></ChunkBoundary>
);
