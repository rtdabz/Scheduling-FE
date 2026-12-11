import campusPhoto from '../../assets/campus-bg.webp';

export default function CampusSignInBackdrop({ alt = '', className = '' }: { alt?: string; className?: string }) {
  return (
    <div className={`pointer-events-none absolute inset-0 isolate overflow-hidden bg-[#4e0a10] ${className}`}>
      <img
        src={campusPhoto}
        alt={alt}
        className="h-full w-full object-cover object-center opacity-45 filter contrast-105 saturate-110"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#36060b] via-[#4e0a10]/75 to-[#5A1220]/65 mix-blend-multiply" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/55" />
    </div>
  );
}
