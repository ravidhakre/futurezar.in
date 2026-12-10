import React, { useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { HERO_SLIDES } from '../../data/mock/websiteData';
import Button from '../common/Button';

export default function HeroSlider() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 6500);
    return () => clearInterval(timer);
  }, [paused]);

  const goPrev = () => setActiveIndex((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  const goNext = () => setActiveIndex((prev) => (prev + 1) % HERO_SLIDES.length);

  const slide = HERO_SLIDES[activeIndex];

  return (
    <section
      className="relative overflow-hidden border-b border-[#E5EAF0] bg-[#16324F]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-label="FutureZar Featured Highlights"
    >
      <div className="relative min-h-[540px] sm:min-h-[580px] lg:min-h-[620px] flex items-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={slide.id}
            initial={{ opacity: 0.3, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0.25 }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
            className="absolute inset-0"
          >
            <img
              src={slide.image}
              alt={slide.imageAlt}
              className="h-full w-full object-cover object-center"
            />
            {/* Deepened directional corporate scrim for razor-sharp text legibility across all slides */}
            <div className="absolute inset-0 bg-gradient-to-r from-[#0E2238]/95 via-[#16324F]/82 to-[#16324F]/35" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0E2238]/60 via-transparent to-transparent" />
          </motion.div>
        </AnimatePresence>

        {/* Content Panel */}
        <div className="container-fz relative z-10 py-16 pb-24 sm:py-20 sm:pb-24 lg:py-24">
          <div className="max-w-2xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={slide.id}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.38 }}
              >
                <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-[#0E2238]/55 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-md">
                  <Sparkles className="h-3.5 w-3.5 text-[#FF8A35]" />
                  <span>{slide.eyebrow}</span>
                </div>

                <h1 className="mt-5 font-display text-3xl font-extrabold leading-[1.12] tracking-tight text-white drop-shadow-sm sm:text-5xl lg:text-[54px]">
                  {slide.heading}
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-100 sm:text-lg">
                  {slide.description}
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3.5">
                  <Button to={slide.ctaTo} variant="cta" size="lg">
                    {slide.ctaLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button
                    to={slide.secondaryTo}
                    variant="outlineLight"
                    size="lg"
                    className="bg-[#0E2238]/45 border-white/50 hover:bg-[#0E2238]/70"
                  >
                    {slide.secondaryLabel}
                  </Button>
                </div>

                <div className="mt-8 inline-flex items-center gap-2.5 rounded-xl border border-white/20 bg-[#0E2238]/65 px-4 py-2 text-xs font-medium text-slate-100 backdrop-blur-sm">
                  <span className="h-2 w-2 rounded-full bg-[#159BD7]" />
                  <span>{slide.highlightTag}</span>
                  <span className="text-white/40">|</span>
                  <span>Slide 0{activeIndex + 1} / 0{HERO_SLIDES.length}</span>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Bottom Control Bar: Pagination Dots + Non-overlapping Prev/Next Arrows */}
        <div className="absolute bottom-6 left-0 right-0 z-20">
          <div className="container-fz flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5" role="tablist" aria-label="Slide pagination">
              {HERO_SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === activeIndex}
                  aria-label={`Go to slide ${idx + 1}: ${s.heading}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`h-2.5 rounded-full transition-all duration-300 ${
                    idx === activeIndex ? 'w-10 bg-[#FF8A35]' : 'w-2.5 bg-white/55 hover:bg-white/85'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={goPrev}
                aria-label="Previous slide"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-[#0E2238]/70 text-white backdrop-blur-md transition-all hover:border-[#159BD7] hover:bg-[#159BD7]"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Next slide"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-[#0E2238]/70 text-white backdrop-blur-md transition-all hover:border-[#159BD7] hover:bg-[#159BD7]"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
