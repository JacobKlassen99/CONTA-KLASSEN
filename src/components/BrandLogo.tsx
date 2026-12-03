import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md' }) => {
  const dimensions =
    size === 'sm'
      ? 'h-7 w-7 rounded-md text-xs'
      : size === 'lg'
        ? 'h-12 w-12 rounded-xl text-xl'
        : 'h-8 w-8 rounded-lg text-sm';

  return (
    <div
      className={`${dimensions} bg-emerald-600 text-white font-bold tracking-tight flex items-center justify-center select-none shrink-0`}
      aria-label="JL"
    >
      JL
    </div>
  );
};
