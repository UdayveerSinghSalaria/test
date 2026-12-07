        // ================================
        // REGISTER GSAP PLUGINS
        // ================================
        gsap.registerPlugin(ScrollTrigger);

        // ================================
        // ELEMENT REFERENCES
        // ================================
        const heroModel1 = document.querySelector('#product-model-1');
        const heroModel2 = document.querySelector('#product-model-2');
        const cards = document.querySelectorAll('.card');
        const heroCenter = document.querySelector('.hero-center');
        const loadingScreen = document.getElementById('loading-screen');
        const loadingBarFill = document.getElementById('loading-bar-fill');
        const loadingPercent = document.getElementById('loading-percent');
        const header = document.getElementById('site-header');
        const hamburger = document.getElementById('hamburger');
        const mobileMenu = document.getElementById('mobile-menu');

        let isSwitching = false;
        let activeHeroImg = heroModel1;
        let inactiveHeroImg = heroModel2;

        // ================================
        // LOADING SCREEN
        // ================================
        function dismissLoadingScreen() {
            if (!loadingScreen || !loadingBarFill || !loadingPercent) return;
            if (loadingScreen.classList.contains('dismissed')) return;

            loadingBarFill.style.width = '100%';
            loadingPercent.textContent = '100%';

            setTimeout(() => {
                loadingScreen.classList.add('dismissed');
                document.body.classList.remove('loading');

                // Start hero entrance animation
                setTimeout(animateHeroEntrance, 300);

                // Remove from DOM after transition
                setTimeout(() => {
                    loadingScreen.style.display = 'none';
                }, 1000);
            }, 400);
        }

        // Dismiss after short delay (images load fast)
        setTimeout(dismissLoadingScreen, 800);

        // ================================
        // HERO ENTRANCE ANIMATION
        // ================================
        function animateHeroEntrance() {
            gsap.to('.hero-anim', {
                opacity: 1,
                y: 0,
                duration: 0.9,
                stagger: 0.1,
                ease: 'power3.out'
            });

            // Fade in scroll indicator separately (delayed)
            gsap.to('#scroll-indicator', {
                opacity: 1,
                duration: 0.8,
                delay: 1.2,
                ease: 'power2.out'
            });
        }

        // Re-trigger hero entrance when scrolling back to top
        if (document.getElementById('home')) {
            ScrollTrigger.create({
                trigger: '#home',
                start: 'top center',
                end: 'bottom center',
                onEnterBack: () => {
                    // Ensure hero elements are visible when scrolling back up
                    gsap.set('.hero-anim', { opacity: 1, y: 0 });
                    gsap.set('#scroll-indicator', { opacity: 1 });
                }
            });
        }

        // ================================
        // CARD CLICK → IMAGE SWAP
        // ================================
        cards.forEach(card => {
            card.addEventListener('click', () => {
                if (isSwitching) return;
                const targetTheme = card.dataset.theme;

                if (card.classList.contains('active')) return;

                cards.forEach(c => c.classList.remove('active'));
                card.classList.add('active');

                swapProductImage(targetTheme);
            });
        });

        // ================================
        // URL PARAM → PRODUCT SELECTION
        // ================================
        const urlParams = new URLSearchParams(window.location.search);
        const productParam = urlParams.get('product');
        if (productParam) {
            const targetCard = [...cards].find(c => {
                if (productParam === 'consequence') return c.dataset.theme === 'wine';
                if (productParam === 'choice') return c.dataset.theme === 'gray';
                return false;
            });
            if (targetCard && !targetCard.classList.contains('active')) {
                cards.forEach(c => c.classList.remove('active'));
                targetCard.classList.add('active');
                swapProductImage(targetCard.dataset.theme);
            }
        }

        // Initialize content blocks based on active card
        const activeCard = document.querySelector('.card.active');
        if (activeCard) {
            const initialProduct = activeCard.dataset.theme === 'gray' ? 'choice' : 'consequence';
            swapContentBlocks(initialProduct);
        }

        // ================================
        // IMAGE SWAP FUNCTION
        // ================================
        function swapProductImage(targetTheme) {
            if (isSwitching) return;
            isSwitching = true;

            // Swap product-specific content
            const productType = targetTheme === 'gray' ? 'choice' : 'consequence';
            swapContentBlocks(productType);

            // Crossfade hero images
            activeHeroImg.classList.remove('active');
            activeHeroImg.classList.add('leaving');

            setTimeout(() => {
                activeHeroImg.classList.remove('leaving');
                activeHeroImg.style.opacity = '0';

                inactiveHeroImg.classList.add('entering');

                setTimeout(() => {
                    inactiveHeroImg.classList.remove('entering');
                    inactiveHeroImg.classList.add('active');
                    inactiveHeroImg.style.opacity = '';

                    const temp = activeHeroImg;
                    activeHeroImg = inactiveHeroImg;
                    inactiveHeroImg = temp;

                    isSwitching = false;
                }, 600);
            }, 500);
        }

        // ================================
        // CONTENT BLOCK SWAP
        // ================================
        function swapContentBlocks(productType) {
            // Swap ingredients
            document.querySelectorAll('.product-ingredients').forEach(el => {
                el.style.display = el.dataset.ingredients === productType ? 'block' : 'none';
            });

            // Swap flavors
            document.querySelectorAll('.product-flavors').forEach(el => {
                el.style.display = el.dataset.flavors === productType ? 'block' : 'none';
            });

            // Keep hero CTA buttons targeted at the selected hero product
            document.querySelectorAll('.hero-cta [data-add]').forEach(el => {
                el.setAttribute('data-add', productType);
            });
            document.querySelectorAll('.hero-cta [data-buy]').forEach(el => {
                el.setAttribute('data-buy', productType);
            });
        }

        // ================================
        // MOUSE TRACKING & PARALLAX
        // ================================
        let mouse = { x: 0, y: 0 };
        let currentMouse = { x: 0, y: 0 };

        window.addEventListener('mousemove', (e) => {
            mouse.x = (e.clientX / window.innerWidth) - 0.5;
            mouse.y = (e.clientY / window.innerHeight) - 0.5;
        });

        function animate() {
            currentMouse.x += (mouse.x - currentMouse.x) * 0.05;
            currentMouse.y += (mouse.y - currentMouse.y) * 0.05;

            // Parallax hero images (homepage only)
            if (heroModel1 && heroModel2) {
                const moveX = currentMouse.x * 15;
                const moveY = currentMouse.y * 10;
                heroModel1.style.transform = `translate(calc(-50% + ${moveX}px), calc(-50% + ${moveY}px))`;
                heroModel2.style.transform = `translate(calc(-50% + ${moveX}px), calc(-50% + ${moveY}px))`;
            }

            document.querySelectorAll('.hexagon, .diamond').forEach((el, i) => {
                const speed = (i % 3 + 1) * 5;
                const x = currentMouse.x * speed;
                const y = currentMouse.y * speed;
                el.style.transform = `translate(${x}px, ${y}px)${el.classList.contains('diamond') ? ' rotate(45deg)' : ''}`;
            });

            requestAnimationFrame(animate);
        }

        animate();

        // ================================
        // PARTICLES
        // ================================
        const particlesContainer = document.getElementById('particles-container');

        function createParticle() {
            if (!particlesContainer) return;
            const particle = document.createElement('div');
            particle.className = 'particle';
            const size = Math.random() * 3 + 1.5 + 'px';
            particle.style.width = size;
            particle.style.height = size;
            particle.style.left = Math.random() * 100 + '%';
            particle.style.bottom = '-10px';

            const duration = Math.random() * 5 + 4;
            particle.style.animation = `floatUpParticle ${duration}s linear forwards`;

            particlesContainer.appendChild(particle);
            setTimeout(() => particle.remove(), duration * 1000);
        }

        setInterval(createParticle, 300);

        for (let i = 0; i < 12; i++) {
            setTimeout(createParticle, i * 120);
        }

        // ================================
        // HEADER SCROLL BEHAVIOR
        // ================================
        let lastScrollY = 0;
        let scrollTimeout;

        window.addEventListener('scroll', () => {
            const currentScrollY = window.scrollY;

            if (header) {
                // Blur background when scrolled
                if (currentScrollY > 80) {
                    header.classList.add('scrolled');
                } else {
                    header.classList.remove('scrolled');
                }

                // Auto-hide on scroll down, show on scroll up
                if (currentScrollY > lastScrollY && currentScrollY > 400) {
                    header.classList.add('hidden');
                } else {
                    header.classList.remove('hidden');
                }
            }

            // Fade scroll indicator as user scrolls
            const scrollIndicator = document.getElementById('scroll-indicator');
            if (scrollIndicator) {
                const fadeProgress = Math.min(currentScrollY / 200, 1);
                scrollIndicator.style.opacity = 1 - fadeProgress;
            }

            lastScrollY = currentScrollY;
        });

        // ================================
        // SMOOTH SCROLL NAV
        // ================================
        document.querySelectorAll('.nav-item, .mobile-nav-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                const targetId = item.getAttribute('href');
                const target = document.querySelector(targetId);
                if (target) {
                    const headerHeight = header ? header.offsetHeight : 0;
                    const targetPosition = target.getBoundingClientRect().top + window.scrollY - headerHeight;
                    window.scrollTo({ top: targetPosition, behavior: 'smooth' });
                } else {
                    // Section lives on the homepage (e.g. product pages) → navigate there
                    const base = document.body.getAttribute('data-base') || '';
                    window.location.href = base + 'index.html' + targetId;
                }

                // Close mobile menu if open
                if (mobileMenu && mobileMenu.classList.contains('active') && hamburger) {
                    hamburger.classList.remove('active');
                    mobileMenu.classList.remove('active');
                }
            });
        });

        // ================================
        // ACTIVE SECTION TRACKING
        // ================================
        const navItems = document.querySelectorAll('.nav-item');
        const mobileNavItems = document.querySelectorAll('.mobile-nav-item');
        const sectionIds = ['home', 'story', 'ingredients', 'taste', 'eco'];

        sectionIds.forEach(id => {
            const section = document.getElementById(id);
            if (!section) return;

            ScrollTrigger.create({
                trigger: section,
                start: 'top center',
                end: 'bottom center',
                onEnter: () => setActiveNav(id),
                onEnterBack: () => setActiveNav(id),
            });
        });

        function setActiveNav(id) {
            navItems.forEach(item => {
                item.classList.toggle('active', item.getAttribute('href') === '#' + id);
            });
            mobileNavItems.forEach(item => {
                item.classList.toggle('active', item.getAttribute('href') === '#' + id);
            });
        }

        // ================================
        // MOBILE HAMBURGER
        // ================================
        if (hamburger) {
            hamburger.addEventListener('click', () => {
                hamburger.classList.toggle('active');
                if (mobileMenu) mobileMenu.classList.toggle('active');
            });
        }

        // ================================
        // SCROLL-TRIGGERED SECTION ANIMATIONS
        // ================================
        // Set initial hidden state for animated items
        gsap.set('.anim-item', { opacity: 0, y: 45 });

        // Use ScrollTrigger.batch for reliable reveal
        ScrollTrigger.batch('.anim-item', {
            start: 'top 88%',
            onEnter: (batch) => {
                gsap.to(batch, {
                    opacity: 1,
                    y: 0,
                    duration: 0.8,
                    stagger: 0.12,
                    ease: 'power3.out',
                    overwrite: true,
                });
            },
            once: true,
        });

        // ================================
        // COUNTER ANIMATIONS (Ingredients)
        // ================================
        document.querySelectorAll('.counter').forEach(el => {
            const target = parseFloat(el.dataset.target);

            ScrollTrigger.create({
                trigger: el.closest('.ingredient-card'),
                start: 'top 85%',
                once: true,
                onEnter: () => {
                    const obj = { val: 0 };
                    gsap.to(obj, {
                        val: target,
                        duration: 2,
                        ease: 'power2.out',
                        onUpdate: () => {
                            if (target < 10 && target % 1 !== 0) {
                                el.textContent = obj.val.toFixed(1);
                            } else {
                                el.textContent = Math.round(obj.val);
                            }
                        }
                    });
                }
            });
        });

        // ================================
        // FLAVOR METER FILL ANIMATION
        // ================================
        document.querySelectorAll('.flavor-meter-fill').forEach(bar => {
            const targetWidth = bar.dataset.width;

            ScrollTrigger.create({
                trigger: bar.closest('.flavor-card'),
                start: 'top 85%',
                once: true,
                onEnter: () => {
                    bar.style.width = targetWidth;
                }
            });
        });

        // ================================
        // SECTION HEADING PARALLAX
        // ================================
        gsap.utils.toArray('.section-heading').forEach(heading => {
            const sectionTrigger = heading.closest('.content-section') || heading.closest('.site-footer');
            if (!sectionTrigger) return;
            gsap.to(heading, {
                y: -20,
                ease: 'none',
                scrollTrigger: {
                    trigger: sectionTrigger,
                    start: 'top bottom',
                    end: 'bottom top',
                    scrub: 1.5
                }
            });
        });

        // Footer CTA parallax
        const footerCta = document.querySelector('.footer-cta');
        if (footerCta) {
            gsap.to(footerCta, {
                y: -15,
                ease: 'none',
                scrollTrigger: {
                    trigger: '.site-footer',
                    start: 'top bottom',
                    end: 'bottom top',
                    scrub: 1.5
                }
            });
        }

