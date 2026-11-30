// Created at: 2026-11-30 09:38

/**
 * Inicializa o side-scrolling da barra superior com:
 * - Indicador fino estilo iPhone (pill proporcional abaixo do menu)
 * - Conversão de scroll vertical do mouse (wheel) para horizontal
 * - Suporte nativo a trackpad e touch
 */
function initTopbarScroll() {
  const container = document.getElementById('topbar-scroll-container');
  const indicator = document.getElementById('topbar-scroll-indicator');
  const thumb = document.getElementById('topbar-scroll-thumb');

  if (!container || !indicator || !thumb) return;

  const updateIndicator = () => {
    const { scrollLeft, scrollWidth, clientWidth } = container;
    const maxScroll = scrollWidth - clientWidth;

    if (maxScroll <= 2) {
      indicator.classList.remove('is-visible');
      return;
    }

    indicator.classList.add('is-visible');

    const trackWidth = indicator.clientWidth || 120;
    const thumbRatio = Math.max(0.24, Math.min(1, clientWidth / scrollWidth));
    const thumbWidth = trackWidth * thumbRatio;
    const maxThumbOffset = trackWidth - thumbWidth;
    const scrollProgress = Math.max(0, Math.min(1, scrollLeft / maxScroll));

    thumb.style.width = `${thumbWidth}px`;
    thumb.style.transform = `translateX(${scrollProgress * maxThumbOffset}px)`;
  };

  container.addEventListener('scroll', updateIndicator, { passive: true });
  window.addEventListener('resize', updateIndicator, { passive: true });

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(container);
    Array.from(container.children).forEach((child) => observer.observe(child));
  }

  // Converte a roda vertical do mouse em rolagem horizontal, mantendo deltaX nativo do trackpad
  container.addEventListener(
    'wheel',
    (event) => {
      if (container.scrollWidth <= container.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
        event.preventDefault();
        container.scrollLeft += event.deltaY;
      }
    },
    { passive: false }
  );

  updateIndicator();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTopbarScroll);
} else {
  initTopbarScroll();
}
