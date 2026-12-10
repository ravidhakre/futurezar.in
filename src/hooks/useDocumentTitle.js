import { useEffect } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | FutureZar` : 'FutureZar — Training AI for the Real World';
  }, [title]);
}
