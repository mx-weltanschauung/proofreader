/** Имя файла из Content-Disposition; без него — запасное. */
function filenameFrom(header: string | null, fallback: string): string {
  const star = header?.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // битая кодировка — пробуем простое имя
    }
  }
  const plain = header?.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : fallback;
}

export async function downloadAttachment(
  url: string,
  fallbackName: string,
  authenticated: boolean,
) {
  let token: string | null = null;
  if (authenticated) {
    try {
      token = localStorage.getItem('token');
    } catch {
      // Если хранилище закрыто, запрос остаётся анонимным.
    }
  }
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw Object.assign(new Error(`HTTP ${response.status}`), {
      response: { status: response.status, data },
    });
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filenameFrom(response.headers.get('Content-Disposition'), fallbackName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
