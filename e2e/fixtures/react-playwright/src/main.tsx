import { createRoot } from 'react-dom/client';

import { Badge } from './Badge';
import { Button } from './Button';

// Each test opens one component by its path: /button or /badge.
const page = location.pathname === '/badge' ? <Badge text="New" /> : <Button label="Button" />;

createRoot(document.getElementById('root')!).render(page);
